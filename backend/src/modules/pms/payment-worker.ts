import { createHash, randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import type { ChatAttachment } from '../conversations/contracts';
import { db } from '../../config/db';
import { env } from '../../config/env';
import { audit } from '../../lib/audit';
import { workingStatus } from '../chatbot-settings/contracts';
import { scopedSettings } from '../chatbot-settings/runtime';
import { chatChanges, publishEvent, serializeConversation, serializeMessage, updateState,
  type ConversationRow, type MessageRow } from '../conversations/conversations.service';
import { PmsClient, PmsError, type PmsRequest } from './client';
import { paymentQrAvailable, paymentQrAttachment, paymentPollingComplete, projectPayment, type PaymentEvent } from './payments';
import { matchesApprovedHold } from './hold-terms';
import { bookerContact, bookingSummary } from './stay-summary';
import { saveSystemNote } from '../conversations/internal-notes';

const money = (n: number) => new Intl.NumberFormat('vi-VN').format(n) + 'đ';
const resourceId = (v: unknown): string => {
  if ((typeof v !== 'number' && typeof v !== 'string') || !/^[A-Za-z0-9_-]{1,128}$/.test(String(v))) {
    throw new PmsError('INVALID_PMS_RESPONSE');
  }
  return String(v);
};

/** One leased payment at a time. Callback inbox and status polling share this path. */
export async function runNextPayment(): Promise<boolean> {
  if (!env.pmsListingUrl || !env.pmsApiKey || !env.pmsScopes.includes('reservations:read')) return false;
  const client = new PmsClient({ listingUrl: env.pmsListingUrl, apiKey: env.pmsApiKey, timeoutMs: env.pmsTimeoutMs });
  const payment = await db.transaction(async trx => {
    const row = await trx('pms_payments as p').where('p.listing_url', client.listingUrl)
      .where('p.next_attempt_at', '<=', trx.fn.now())
      .where(q => q.whereNull('p.lease_until').orWhere('p.lease_until', '<', trx.fn.now()))
      .where(q => q.whereNull('p.processed_at')
        .orWhereExists(trx('pms_payment_events as e').select(trx.raw('1')).whereNull('e.processed_at')
          .whereRaw("e.payload->'data'->>'paymentId' = p.id::text")))
      .orderBy('p.next_attempt_at').forUpdate('p').skipLocked().first();
    if (!row) return null;
    const lease = randomUUID();
    await trx('pms_payments').where({ id: row.id }).update({ lease_token: lease,
      lease_until: new Date(Date.now() + env.pmsTimeoutMs * 12 + 30000) });
    return { ...row, lease_token: lease };
  });
  if (!payment) return false;
  const owns = () => db('pms_payments').where({ id: payment.id, lease_token: payment.lease_token });
  const events = await db('pms_payment_events').whereNull('processed_at')
    .whereRaw("payload->'data'->>'paymentId' = ?", [payment.id]).orderBy('received_at');
  let paymentSnapshot = payment.payment;
  try {
    if(payment.error_code==='BOOKING_TERMS_CHANGED'){await finish('BOOKING_TERMS_CHANGED');return true;}
    const mismatched = events.some(row => {
      const e = (row.payload as PaymentEvent).data;
      return e.listingId !== client.listingUrl.split('/').at(-1) || e.externalId !== payment.external_id ||
        e.holdId !== payment.hold_id || payment.reservation_id && e.reservationId !== payment.reservation_id ||
        e.amount !== payment.payment.amount || e.currency !== payment.payment.currency || e.purpose !== payment.payment.purpose;
    });
    if (mismatched) { await finish('PAYMENT_MISMATCH'); return true; }
    // A duplicate event must not publish or book twice, even after a process restart.
    if (payment.processed_at && payment.payment.status === 'SUCCEEDED') { await acknowledgeEvents(); return true; }
    const response = await client.request({ method: 'GET', path: `/payments/${payment.id}` });
    const current = projectPayment(response.data);
    if (current.id !== payment.id || current.amount !== payment.payment.amount || current.purpose !== payment.payment.purpose ||
      current.currency !== payment.payment.currency || current.holdId !== payment.hold_id ||
      payment.reservation_id && current.reservationId !== payment.reservation_id) {
      await finish('PAYMENT_MISMATCH'); return true;
    }
    paymentSnapshot = current;
    await owns().update({ payment: current, ...(current.qr ? {qr:current.qr} : {}) });
    if (current.status !== 'SUCCEEDED') {
      if (paymentPollingComplete(current) && events.length === 0) {
        await owns().update({ processed_at: new Date() });
        return true;
      }
      if (paymentQrAvailable(current) && !payment.qr_sent_at) {
        const target=(await client.request({method:'GET',path:payment.hold_id?`/holds/${resourceId(payment.hold_id)}`:
          `/reservations/${resourceId(payment.reservation_id)}`})).data;
        const valid=payment.hold_id?['HOLD','PAYMENT_REVIEW'].includes(target.status)&&
          (target.expiresAt==null?target.status==='PAYMENT_REVIEW':Date.parse(target.expiresAt)>Date.now()):['UNPAID','CONFIRMED'].includes(target.status);
        if(!valid)return true;
        await db.transaction(async trx => {
          const c = await trx<ConversationRow>('conversations').where({id:payment.conversation_id}).forUpdate().first();
          const row = await trx('pms_payments').where({id:payment.id,lease_token:payment.lease_token}).forUpdate().first();
          if(!c||c.mode!=='BOT'||c.status!=='OPEN'||!row||row.qr_sent_at)return;
          // The originating AI reply publishes the QR and its delivery marker atomically.
          // If that job is canceled (e.g. by takeover), this worker can deliver it after BOT resumes.
          const replying = await trx('pms_actions as a').join('ai_jobs as j', 'j.id', 'a.executed_job_id')
            .where({ 'a.conversation_id': c.id, 'a.listing_url': client.listingUrl, 'a.state': 'DONE' })
            .whereIn('j.state', ['PENDING', 'PROCESSING'])
            .whereRaw("a.result->'output'->'data'->'payment'->>'id' = ?", [payment.id]).first();
          if (replying) return;
          await publishMessage(trx,c,`QR thanh toán mock ${money(current.amount)} được gửi kèm bên dưới ạ.`,'bot:payment-qr',paymentQrAttachment(current));
          await trx('pms_payments').where({id:payment.id}).update({qr_sent_at:new Date()});
        });
        chatChanges.emit('changed');
      }
      return true;
    }
    if (events.some(row => (row.payload as PaymentEvent).data.requiresReview)) { await finish('PAYMENT_REQUIRES_REVIEW'); return true; }
    if (!env.pmsWritesEnabled || !env.pmsScopes.includes('reservations:write')) { await finish('PAYMENT_WRITES_DISABLED'); return true; }
    const conversation = await db('conversations').where({ id: payment.conversation_id }).first();
    if (!conversation || conversation.trial_id || conversation.status !== 'OPEN' || conversation.mode !== 'BOT') {
      await finish('PAYMENT_STAFF_REVIEW'); return true;
    }
    if (!payment.hold_id) {
      const booking = await client.request({ method: 'GET', path: `/reservations/${resourceId(payment.reservation_id)}` });
      if (booking.data.status !== 'CONFIRMED') { await finish('RESERVATION_NOT_CONFIRMED'); return true; }
      await finishBooking(booking.data,current.amount);
      return true;
    }
    const hold = (await client.request({ method: 'GET', path: `/holds/${resourceId(payment.hold_id)}` })).data;
    if (String(hold.id) !== payment.hold_id || hold.externalId !== payment.external_id) { await finish('PAYMENT_MISMATCH'); return true; }
    if(events.some(row=>{
      const reservationId=(row.payload as PaymentEvent).data.reservationId;
      return reservationId!==null&&reservationId!==String(hold.reservationId);
    })){await finish('PAYMENT_MISMATCH');return true;}
    let reservationId: string;
    if (hold.status === 'CONFIRMED' && hold.reservationId) {
      reservationId = resourceId(hold.reservationId);
    } else {
      // A saved request is replayed first after an uncertain outcome. Never change its version or key.
      let request = payment.confirmation_request as PmsRequest | null;
      if (!request) {
        if (!['HOLD', 'PAYMENT_REVIEW'].includes(hold.status) ||
          hold.expiresAt != null && (!Number.isFinite(Date.parse(hold.expiresAt)) || Date.parse(hold.expiresAt) <= Date.now()) ||
          hold.status === 'HOLD' && !hold.expiresAt) {
          await finish('HOLD_NO_LONGER_VALID'); return true;
        }
        if (hold.depositRemaining !== 0) {
          if (typeof hold.depositRemaining !== 'number') await finish('DEPOSIT_UNKNOWN');
          return true;
        }
        const approved = await db('pms_actions').where({ conversation_id: payment.conversation_id,
          listing_url: client.listingUrl, state: 'DONE' }).whereIn('tool_name', ['pms_create_hold', 'pms_update_hold'])
          .whereRaw("result->'output'->'data'->>'id' = ?", [payment.hold_id]).orderBy('updated_at', 'desc').first();
        if (!approved) { await finish('BOOKING_APPROVAL_MISSING'); return true; }
        if (!matchesApprovedHold(approved.result.output.data, hold)) { await finish('BOOKING_TERMS_CHANGED'); return true; }
        if (!Number.isSafeInteger(hold.version) || hold.version < 1) { await finish('INVALID_PMS_RESPONSE'); return true; }
        request = { method: 'POST', path: '/reservations', body: { holdId: payment.hold_id }, version: hold.version,
          idempotencyKey: 'confirm-' + createHash('sha256').update(`${payment.hold_id}:${payment.id}:${hold.version}`).digest('hex') };
        // Commit the journal before the HTTP write so crashes replay exactly the same request.
        await owns().update({ confirmation_request: request, confirmation_started_at: new Date(), confirmation_uncertain: false });
      } else if (Date.now() - new Date(payment.confirmation_started_at).getTime() > 23 * 3600000) {
        await finish('CONFIRMATION_REPLAY_EXPIRED'); return true;
      }
      try {
        // The same conversation lock used by staff takeover fences the booking write.
        const result = await db.transaction(async trx => {
          const c = await trx('conversations').where({ id: payment.conversation_id }).forUpdate().first();
          const lease = await trx('pms_payments').where({ id: payment.id, lease_token: payment.lease_token }).first();
          if (!lease || !c || c.mode !== 'BOT' || c.status !== 'OPEN' || !env.pmsWritesEnabled) throw new PmsError('PAYMENT_STAFF_REVIEW', 409);
          return client.request(request!);
        });
        if (result.data.status !== 'CONFIRMED') { await finish('RESERVATION_NOT_CONFIRMED'); return true; }
        reservationId = resourceId(result.data.id);
      } catch (error) {
        if (error instanceof PmsError && error.status === 412 && !error.uncertain && !payment.confirmation_uncertain) {
          await owns().update({ confirmation_request: null, confirmation_started_at: null });
          return true;
        }
        if (error instanceof PmsError && (error.uncertain || payment.confirmation_uncertain)) {
          await owns().update({ confirmation_uncertain: true });
        }
        throw error;
      }
    }
    const booking = (await client.request({ method: 'GET', path: `/reservations/${reservationId}` })).data;
    if (booking.status !== 'CONFIRMED' || String(booking.id) !== reservationId) { await finish('RESERVATION_NOT_CONFIRMED'); return true; }
    await finishBooking(booking,current.amount);
  } catch (error) {
    const code = error instanceof PmsError ? error.code : 'PAYMENT_PROCESSING_ERROR';
    await owns().update({ error_code: code });
    if (error instanceof PmsError && error.status < 500 && error.status !== 429 && !error.uncertain && !payment.confirmation_uncertain) {
      await finish(code);
    } else if (error instanceof PmsError && error.retryAfterMs) {
      await owns().update({ next_attempt_at: new Date(Date.now() + Math.max(10000, error.retryAfterMs)) });
    }
  } finally {
    await owns().update({ lease_until: null, lease_token: null })
      .returning('id');
    await db('pms_payments').where({ id: payment.id }).where('next_attempt_at', '<=', new Date())
      .update({ next_attempt_at: new Date(Date.now() + 10000) });
  }
  return true;

  async function acknowledgeEvents(trx: Knex | Knex.Transaction = db) {
    if (events.length) await trx('pms_payment_events').whereIn('id', events.map(row => row.id)).update({ processed_at: new Date() });
  }
  async function finishBooking(booking:Record<string,any>,receivedAmount:number) {
    const reservationId=resourceId(booking.id);
    const linked=await db('pms_resources').where({conversation_id:payment.conversation_id,listing_url:client.listingUrl})
      .whereNotNull('identity').where(q=>{
        q.where({kind:'RESERVATION',resource_id:reservationId});
        if(payment.hold_id)q.orWhere({kind:'HOLD',resource_id:payment.hold_id});
      }).orderByRaw("CASE WHEN kind = 'RESERVATION' THEN 0 ELSE 1 END").select('identity').first();
    const contact=bookerContact(booking,linked?.identity);
    await finish(null,bookingSummary(booking,receivedAmount,contact),reservationId,
      contact.name||contact.phone?contact:undefined);
  }
  async function finish(review: string | null, text?: string, reservationId?: string, identity?:Record<string,any>) {
    await db.transaction(async trx => {
      const c = await trx<ConversationRow>('conversations').where({ id: payment.conversation_id }).forUpdate().first();
      const row = await trx('pms_payments').where({ id: payment.id, lease_token: payment.lease_token }).forUpdate().first();
      if (!row) return;
      await acknowledgeEvents(trx);
      await trx('pms_payments').where({ id: payment.id }).update({ processed_at: new Date(), error_code: review });
      if (!c || c.trial_id) return;
      if (reservationId) await trx('pms_resources').insert({ conversation_id: c.id, listing_url: client.listingUrl,
        kind: 'RESERVATION', resource_id: reservationId,identity:identity||null,
      }).onConflict(['conversation_id', 'kind', 'resource_id']).merge(identity?{identity}:{listing_url:client.listingUrl});
      await audit(null, 'PMS_PAYMENT_PROCESSED', c.id, { paymentId: payment.id, reservationId, review }, trx);
      await publishEvent(trx, c.id, 'payment.updated', { paymentId: payment.id, status: paymentSnapshot.status, reservationId, review });
      await saveSystemNote(trx,c.id,`payment:${payment.id}`,
        `TT-1: ${text||'Giao dịch cần nhân viên kiểm tra'}. Payment: ${payment.id}; trạng thái: ${paymentSnapshot.status}; booking: ${reservationId||payment.reservation_id||'chưa xác nhận'}; lý do kiểm tra: ${review||'không'}.`,'Hệ thống');
      if (c.mode !== 'BOT' || c.status !== 'OPEN') return;
      const body = text || 'Nhà cần nhờ nhân viên kiểm tra giao dịch thanh toán và lịch đặt của Bạn ạ.';
      if(await trx('messages').where({conversation_id:c.id,sender_key:'bot:payment',client_message_id:payment.id}).first())return;
      let state = c;
      if (review) {
        const support = workingStatus(await scopedSettings(trx, c.trial_id));
        await updateState(trx, c, { mode: 'WAITING_HUMAN', waiting_since: new Date(),
          handoff_reason: `PS-7: ${review}; payment ${payment.id}`, requested_outside_hours: !support.isOpen,
          next_shift_at: support.nextShiftAt, handoff_notice: support.notice,
        }, { action: 'AI_HANDOFF', actorType: 'SYSTEM', actorName: 'Hệ thống', reason: `PS-7: ${review}` });
        state = (await trx<ConversationRow>('conversations').where({ id: c.id }).first())!;
      } else {
        await trx('ai_jobs').where({ conversation_id: c.id }).whereIn('state', ['PENDING', 'PROCESSING'])
          .update({ state: 'CANCELED', lease_token: null, lease_until: null });
        await trx('conversations').where({ id: c.id }).increment('state_version', 1);
      }
      await publishMessage(trx,state,body,'bot:payment');
    });
    chatChanges.emit('changed');
  }
  async function publishMessage(trx:Knex.Transaction,state:ConversationRow,body:string,senderKey:string,attachments:ChatAttachment[]=[]){
      const [message] = await trx<MessageRow>('messages').insert({ id: randomUUID(), conversation_id: state.id,
        sequence: state.last_sequence + 1, client_message_id: payment.id, sender_key: senderKey,
        sender_type: 'BOT', sender_name: 'AI chatbot', body, attachments:trx.raw('?::jsonb',[JSON.stringify(attachments)]),
      }).returning('*');
      const [updated] = await trx<ConversationRow>('conversations').where({ id: state.id }).update({ last_sequence: message!.sequence,
        last_preview: body.slice(0, 160), last_message_at: message!.created_at, revision: state.revision + 1,
        bot_pending: senderKey==='bot:payment-qr'?state.bot_pending:false,
      }).returning('*');
      const visitor = await trx('chat_visitors').where({ id: state.visitor_id }).first();
      await publishEvent(trx, state.id, 'message.created', { conversation: serializeConversation({ ...updated!, display_name: visitor.display_name }),
        message: serializeMessage(message!),
      });
  }
}

export function startPaymentWorker() {
  let stopped = false, running: Promise<unknown> | undefined;
  const tick = () => {
    if (stopped || running) return;
    running = runNextPayment().catch(() => console.error('Worker thanh toán sẽ thử lại.')).finally(() => { running = undefined; });
  };
  const timer = setInterval(tick, 1000);
  timer.unref(); tick();
  return async () => { stopped = true; clearInterval(timer); await running; };
}
