import { randomUUID } from 'node:crypto';
import { db } from '../../config/db';
import { env } from '../../config/env';
import { AppError } from '../../lib/errors';
import { chatChanges, publishEvent, serializeConversation, serializeMessage, updateState, type ConversationRow, type MessageRow } from './conversations.service';
import { activeTrial,scopedSettings } from '../chatbot-settings/runtime';
import { workingStatus } from '../chatbot-settings/contracts';
import { aiRespond, AiError, type AiMessage, type AiResponder, type AiResponse } from './ai.service';
import { createChatTools } from './chat-tools';
import type { AiToolRuntime } from './ai-tools';
import { saveSystemNote } from './internal-notes';
import { markPaymentQrsSent } from '../pms/payments';

// Jobs survive API restarts. A lease prevents two API processes from publishing the same response.
export async function runNextAiJob(respond: AiResponder = aiRespond): Promise<boolean> {
  const job = await db.transaction(async trx => {
    const row = await trx('ai_jobs as j').join('messages as m', 'm.id', 'j.source_message_id')
      // Compare database timestamps on the database clock, including its sub-millisecond precision.
      .where(builder => builder.where(pending => pending.where('j.state', 'PENDING').where('j.next_attempt_at', '<=', trx.fn.now())).orWhere(expired => expired.where('j.state', 'PROCESSING').where('j.lease_until', '<', trx.fn.now())))
      .whereNotExists(trx('ai_jobs as earlier').join('messages as previous', 'previous.id', 'earlier.source_message_id')
        .select(trx.raw('1')).whereRaw('earlier.conversation_id = j.conversation_id').whereIn('earlier.state', ['PENDING', 'PROCESSING']).whereRaw('previous.sequence < m.sequence'))
      .select('j.*', 'm.body', 'm.sequence as source_sequence').orderBy('j.created_at').orderBy('m.sequence').orderBy('j.id').forUpdate('j').skipLocked().first();
    if (!row) return null;
    const token = randomUUID();
    await trx('ai_jobs').where({ id: row.id }).update({ state: 'PROCESSING', attempts: row.attempts + 1, lease_token: token, lease_until: new Date(Date.now() + env.aiTimeoutMs + 30000) });
    return { ...row, attempts: row.attempts + 1, lease_token: token };
  });
  if (!job) return false;
  let reply: AiResponse | undefined;
  let tools: AiToolRuntime | undefined;
  let failure: unknown;
  try {
    // A prior reply can be stored after the next visitor message when they type quickly.
    // Order those replies with their source turn while excluding future visitor/staff messages.
    const rows = await db('messages as history')
      .leftJoin('ai_jobs as response_job', join => join.on('response_job.id', 'history.client_message_id')
        .andOn('response_job.conversation_id', 'history.conversation_id').andOnVal('history.sender_type', 'BOT'))
      .leftJoin('messages as source', 'source.id', 'response_job.source_message_id')
      .where('history.conversation_id', job.conversation_id)
      .andWhere(before => before.where('history.sequence', '<', job.source_sequence)
        .orWhere(reply => reply.where('history.sender_type', 'BOT').where('source.sequence', '<', job.source_sequence)))
      .select('history.*').orderByRaw('COALESCE(source.sequence, history.sequence) DESC')
      .orderBy('history.sequence', 'desc').limit(30) as MessageRow[];
    const history: AiMessage[] = rows.reverse().map(row => ({ role: row.sender_type === 'VISITOR' ? 'user' : 'assistant', content: row.body }));
    const live = await db<ConversationRow>('conversations').where({ id: job.conversation_id }).first();
    let canRespond = !!live && live.status === 'OPEN' && live.mode === 'BOT' && live.state_version === job.mode_version;
    if (canRespond && live?.trial_id) {
      try { await activeTrial(db, live.trial_id); }
      catch (error) { if (error instanceof AppError && error.status === 410) canRespond = false; else throw error; }
    }
    if (!canRespond) {
      await db('ai_jobs').where({ id: job.id, lease_token: job.lease_token, state: 'PROCESSING' })
        .update({ state: 'CANCELED', lease_token: null, lease_until: null });
      return true;
    }
    tools=await createChatTools({conversationId:job.conversation_id,jobId:job.id,sourceMessageId:job.source_message_id,
      leaseToken:job.lease_token,modeVersion:job.mode_version,message:job.body}, history);
    reply = await respond(job.body, history,tools);
  } catch (error) {
    failure = error;
    console.error('Yêu cầu AI không thành công.', { jobId: job.id, attempt: job.attempts,
      ...(error instanceof AiError ? { status: error.providerStatus, requestId: error.requestId, retryable: error.retryable } : {}) });
  }
  await db.transaction(async trx => {
    // Every operation locks conversation before job, including cancellation during takeover.
    const scope=await trx('conversations').where({id:job.conversation_id}).select('trial_id').first();
    if(scope?.trial_id){try{await activeTrial(trx,scope.trial_id);}catch{await trx('ai_jobs').where({id:job.id,lease_token:job.lease_token}).update({state:'CANCELED',lease_token:null,lease_until:null});return;}}
    const c = await trx<ConversationRow>('conversations').where({ id: job.conversation_id }).forUpdate().first();
    const current = await trx('ai_jobs').where({ id: job.id }).forUpdate().first();
    if (!c || !current || current.state !== 'PROCESSING' || current.lease_token !== job.lease_token) return;
    if (c.status !== 'OPEN' || c.mode !== 'BOT' || c.state_version !== job.mode_version) {
      await trx('ai_jobs').where({ id: job.id }).update({ state: 'CANCELED', lease_token: null, lease_until: null });
      return;
    }
    if (!reply) {
      if (job.attempts < 3 && !(failure instanceof AiError && !failure.retryable)) {
        const delay = Math.max(1000 * 2 ** (job.attempts - 1), failure instanceof AiError ? failure.retryAfterMs : 0);
        await trx('ai_jobs').where({ id: job.id }).update({ state: 'PENDING', lease_token: null, lease_until: null, next_attempt_at: new Date(Date.now() + delay) });
      } else {
        const support = workingStatus(await scopedSettings(trx, c.trial_id));
        await saveSystemNote(trx,c.id,`ai-unavailable:${job.id}`,`AI chưa thể hoàn tất phản hồi. Yêu cầu khách: ${job.body}`,'Hệ thống');
        await updateState(trx, c, { mode: 'WAITING_HUMAN', waiting_since: new Date(), handoff_reason: 'AI tạm thời không phản hồi', requested_outside_hours: !support.isOpen, next_shift_at: support.nextShiftAt, handoff_notice: support.notice }, {
          action: 'AI_UNAVAILABLE', actorType: 'SYSTEM', actorName: 'Hệ thống', reason: 'AI tạm thời không phản hồi',
        });
      }
      return;
    }
    let state = c;
    const notes=[...(tools?.internalNotes||[])];
    if(reply.action==='HANDOFF'&&!notes.length)notes.push([
      reply.handoffReason||'Khách cần nhân viên hỗ trợ',`Yêu cầu khách: ${job.body}`,
      `Dữ kiện: ${JSON.stringify(tools?.scenarioState?.details||{})}`].join('\n'));
    for(const [index,note] of [...new Set(notes)].entries())
      await saveSystemNote(trx,c.id,`ai:${job.id}:${index}`,note);
    if (reply.action === 'HANDOFF') {
      if(tools?.scenarioState)tools.scenarioState.status='WAITING_HUMAN';
      const reason=reply.handoffReason||'Khách yêu cầu gặp nhân viên qua tin nhắn';
      const support=workingStatus(await scopedSettings(trx,c.trial_id));
      // Add office-hours context without replacing emergency contacts or promising a response time.
      if(support.notice)reply={...reply,text:Array.from(`${reply.text}\n\n${support.notice}`).slice(0,4000).join('')};
      await updateState(trx, c, { mode: 'WAITING_HUMAN', waiting_since: new Date(), handoff_reason: Array.from(reason).slice(0,200).join(''),requested_outside_hours:!support.isOpen,next_shift_at:support.nextShiftAt,handoff_notice:support.notice }, {
        action: 'AI_HANDOFF', actorType: 'BOT', actorName: 'AI chatbot', reason,
      });
      state = (await trx<ConversationRow>('conversations').where({ id: c.id }).first())!;
    }
    await trx('ai_jobs').where({ id: job.id }).update({ state: 'DONE', lease_token: null, lease_until: null });
    const another = await trx('ai_jobs').where({ conversation_id: c.id }).whereIn('state', ['PENDING', 'PROCESSING']).first();
    const [message] = await trx<MessageRow>('messages').insert({
      id: randomUUID(), conversation_id: c.id, sequence: state.last_sequence + 1, client_message_id: job.id,
      sender_key: `bot:${reply.provider}`, sender_type: 'BOT', sender_user_id: null, sender_name: 'AI chatbot', body: reply.text,
      attachments:trx.raw('?::jsonb',[JSON.stringify(reply.attachments||[])]),
    }).returning('*');
    await markPaymentQrsSent(trx, c.id, reply.attachments);
    const [updated] = await trx<ConversationRow>('conversations').where({ id: c.id }).update({
      ...(tools?.scenarioState ? { scenario_state: tools.scenarioState } : {}),
      last_sequence: message!.sequence, last_preview: reply.text.slice(0, 160), last_message_at: message!.created_at,
      revision: state.revision + 1, bot_pending: !!another && state.mode === 'BOT',
    }).returning('*');
    const visitor = await trx('chat_visitors').where({ id: c.visitor_id }).first();
    await publishEvent(trx, c.id, 'message.created', {
      conversation: serializeConversation({ ...updated!, display_name: visitor.display_name }), message: serializeMessage(message!),
    });
  });
  chatChanges.emit('changed');
  return true;
}

export function startAiWorker() {
  let stopped = false;
  let running: Promise<void> | undefined;
  const tick = () => {
    if (stopped || running) return;
    running = (async () => {
      try { while (!stopped && await runNextAiJob()) { /* Drain durable queue. */ } }
      catch { console.error('Worker AI tạm ngưng; sẽ thử lại ở lượt kế tiếp.'); }
    })().finally(() => { running = undefined; });
  };
  const timer = setInterval(tick, 400);
  timer.unref(); tick();
  return async () => { stopped = true; clearInterval(timer); await running; };
}
