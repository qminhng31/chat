import { after, before, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { AiToolRuntime } from '../src/modules/conversations/ai-tools';
import { chatbotAssets, systemInstructions } from '../src/modules/conversations/knowledge';

let ai: typeof import('../src/modules/conversations/ai.service');
let config: typeof import('../src/config/env').env;
before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.API_KEY = 'test-api-key';
  process.env.AI_MODEL = 'test-model';
  config = (await import('../src/config/env')).env;
  ai = await import('../src/modules/conversations/ai.service');
});
after(async () => {
  mock.restoreAll();
  await (await import('../src/config/db')).db.destroy();
});

const completed = (content: unknown[]) => Response.json({ status: 'completed', output: [
  { type: 'reasoning', summary: [] }, { type: 'message', role: 'assistant', content },
] });
const functionCall = (id: string, name: string, args: unknown) => Response.json({
  id: 'response-' + id, status: 'completed', output: [{
    type: 'function_call', call_id: id, name, arguments: JSON.stringify(args),
  }],
});
const expectedInstructions = systemInstructions();
function provider(final: () => Response | Promise<Response>) {
  const calls: { body: any; headers: Headers }[] = [];
  const fetch = mock.method(globalThis, 'fetch', async (input, init) => {
    assert.equal(String(input), 'https://api.openai.com/v1/responses');
    const body = JSON.parse(String(init?.body));
    calls.push({ body, headers: new Headers(init?.headers) });
    if (body.tool_choice?.name === 'get_scenario') return functionCall('select-' + calls.length, 'get_scenario', { scenario_id: 'TH-1' });
    return final();
  });
  return { calls, restore: () => fetch.mock.restore() };
}

test('provider gets the complete catalog, unchanged history and a required scenario call before replying', async () => {
  const fixture = provider(() => completed([
    { type: 'output_text', text: 'Xin chào' }, { type: 'output_text', text: 'Mình có thể hỗ trợ bạn.' },
  ]));
  try {
    const history = Array.from({ length: 35 }, (_, index) => ({ role: 'user' as const, content: `Tin ${index}` }));
    assert.deepEqual(await ai.aiRespond('Câu hỏi mới', history), {
      provider: 'openai', action: 'REPLY', text: 'Xin chào\nMình có thể hỗ trợ bạn.',
    });
    assert.equal(fixture.calls.length, 2);
    const { body, headers } = fixture.calls[0]!;
    assert.equal(headers.get('authorization'), 'Bearer test-api-key');
    assert.equal(body.model, 'test-model');
    assert.equal(body.instructions, expectedInstructions);
    assert.deepEqual(body.tool_choice, { type: 'function', name: 'get_scenario' });
    assert.equal(body.parallel_tool_calls, false);
    assert.deepEqual(body.input.slice(0, 30), history.slice(-30));
    assert.equal(body.input[30].role, 'developer');
    assert.match(body.input[30].content, /SAVED_CONVERSATION_DATA/);
    assert.doesNotMatch(body.input[30].content, /KNOWLEDGE_DATA/);
    assert.deepEqual(body.input.at(-1), { role: 'user', content: 'Câu hỏi mới' });
    assert.equal(body.input.length, 32);
    const next = fixture.calls[1]!.body;
    assert.equal(next.previous_response_id, 'response-select-1');
    assert.equal(next.tool_choice, undefined);
    assert.equal(next.instructions, expectedInstructions);
    assert.equal(next.input[0].call_id, 'select-1');
    assert.equal(JSON.parse(next.input[0].output).SCENARIO_DATA.scenario.id, 'TH-1');
  } finally { fixture.restore(); }
});

test('long history and current questions cannot truncate the selection catalog or message contents', async () => {
  const message = 'Giữ nguyên câu hỏi và chi tiết 😀 '.repeat(100);
  const history = Array.from({ length: 30 }, (_, index) => ({
    role: index % 2 ? 'assistant' as const : 'user' as const, content: `Tin ${index}: ` + 'Chi tiết cần giữ 😀 '.repeat(180),
  }));
  const fixture = provider(() => completed([{ type: 'output_text', text: 'Đã nhận' }]));
  try {
    await ai.aiRespond(message, history);
    const body = fixture.calls[0]!.body;
    assert.deepEqual(body.input.slice(0, 30), history);
    assert.deepEqual(body.input.at(-1), { role: 'user', content: message });
    assert.equal(body.instructions, expectedInstructions);
    assert.equal(body.instructions.split('\n').filter((line: string) => /^(TH|PS)-\d+ \|/.test(line)).length, 29);
    assert.equal(body.store, true);
  } finally { fixture.restore(); }
});

test('all configured models keep provider defaults for reasoning, output length and verbosity', async () => {
  const previous = config.aiModel;
  const fixture = provider(() => completed([{ type: 'output_text', text: 'OK' }]));
  try {
    for (const model of ['gpt-6-luna', 'test-model']) {
      config.aiModel = model;
      await ai.aiRespond('Xin chào');
      for (const { body } of fixture.calls.slice(-2)) {
        for (const parameter of ['reasoning', 'text', 'max_output_tokens']) assert.equal(Object.hasOwn(body, parameter), false);
        assert.equal(body.store, true);
      }
    }
  } finally { config.aiModel = previous; fixture.restore(); }
});

test('replying before the mandatory scenario retrieval fails closed without a paid retry', async () => {
  const fetch = mock.method(globalThis, 'fetch', async () => completed([{ type: 'output_text', text: 'Bỏ qua quy trình' }]));
  try {
    await assert.rejects(ai.aiRespond('Báo giá'), error => error instanceof ai.AiError && !error.retryable);
    assert.equal(fetch.mock.callCount(), 1);
  } finally { fetch.mock.restore(); }
});

test('an invalid scenario ID keeps retrieval mandatory until the model corrects it', async () => {
  const bodies: any[] = [];
  const fetch = mock.method(globalThis, 'fetch', async (_input, init) => {
    const body = JSON.parse(String(init?.body)); bodies.push(body);
    if (bodies.length === 1) return functionCall('bad-id', 'get_scenario', { scenario_id: 'TH-999' });
    if (bodies.length === 2) {
      assert.equal(body.tool_choice.name, 'get_scenario');
      assert.equal(JSON.parse(body.input[0].output).code, 'SCENARIO_NOT_FOUND');
      return functionCall('good-id', 'get_scenario', { scenario_id: 'TH-1' });
    }
    assert.equal(body.tool_choice, undefined);
    return completed([{ type: 'output_text', text: 'Đã chọn đúng' }]);
  });
  try { assert.equal((await ai.aiRespond('Xin chào')).text, 'Đã chọn đúng'); assert.equal(bodies.length, 3); }
  finally { fetch.mock.restore(); }
});

test('a token-cap or content-filter stop cannot trigger identical paid retries', async () => {
  for (const reason of ['max_output_tokens', 'content_filter', 'max_messages']) {
    const fetch = mock.method(globalThis, 'fetch', async () => Response.json({ status: 'incomplete', incomplete_details: { reason }, output: [] }));
    try { await assert.rejects(ai.aiRespond('Câu hỏi'), error => error instanceof ai.AiError && !error.retryable); }
    finally { fetch.mock.restore(); }
  }
});

test('usage logs expose token counts without leaking the question or response', async () => {
  const logs: unknown[][] = [];
  const log = mock.method(console, 'info', (...args: unknown[]) => { logs.push(args); });
  const fixture = provider(() => Response.json({ id: 'response-fixture', status: 'completed',
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Nội dung trả lời riêng tư' }] }],
    usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 64 }, output_tokens_details: { reasoning_tokens: 8 } },
  }));
  try {
    await ai.aiRespond('Câu hỏi riêng tư', [{ role: 'user', content: 'Lịch sử riêng tư' }]);
    const data = logs[0]?.[1] as any;
    assert.equal(data.inputTokens, 100); assert.equal(data.outputTokens, 20);
    assert.equal(data.cachedInputTokens, 64); assert.equal(data.reasoningTokens, 8);
    assert.equal(data.responseId, 'response-fixture'); assert.ok(!JSON.stringify(logs).includes('riêng tư'));
  } finally { log.mock.restore(); fixture.restore(); }
});

test('handoff works without credentials while ordinary input requires configured AI', async () => {
  const previous = config.aiApiKey; config.aiApiKey = '';
  const fetch = mock.method(globalThis, 'fetch', async () => { throw new Error('Must not call provider'); });
  try {
    assert.equal((await ai.aiRespond(' NV ')).action, 'HANDOFF');
    await assert.rejects(ai.aiRespond('Xin chào'), error => error instanceof ai.AiError && error.status === 503 && !error.retryable);
    assert.equal(fetch.mock.callCount(), 0);
  } finally { config.aiApiKey = previous; fetch.mock.restore(); }
});

test('upstream failures are sanitized and retry only temporary errors', async () => {
  for (const status of [400, 401, 403, 404, 408, 409, 429, 500, 503]) {
    const fetch = mock.method(globalThis, 'fetch', async () => Response.json({ error: 'sensitive-upstream-body' }, {
      status, headers: { 'retry-after': '7', 'x-request-id': 'request-fixture' },
    }));
    try {
      await assert.rejects(ai.aiRespond('Câu hỏi'), error => {
        assert.ok(error instanceof ai.AiError);
        assert.equal(error.providerStatus, status);
        assert.equal(error.retryable, [408, 409, 429].includes(status) || status >= 500);
        assert.equal(error.retryAfterMs, 7000); assert.equal(error.requestId, 'request-fixture');
        assert.ok(!error.message.includes('sensitive')); return true;
      });
    } finally { fetch.mock.restore(); }
  }
});

test('empty, malformed and incomplete responses fail instead of publishing placeholders', async () => {
  for (const response of [Response.json(null), Response.json({ status: 'completed', output: [] }),
    Response.json({ status: 'incomplete', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Partial' }] }] }),
    new Response('invalid-json')]) {
    const fetch = mock.method(globalThis, 'fetch', async () => response);
    try { await assert.rejects(ai.aiRespond('Câu hỏi'), error => error instanceof ai.AiError && error.status === 502); }
    finally { fetch.mock.restore(); }
  }
});

test('refusals and Unicode responses remain valid after loading a scenario', async () => {
  const refusal = provider(() => completed([{ type: 'refusal', refusal: 'Mình không thể hỗ trợ yêu cầu này.' }]));
  try { assert.equal((await ai.aiRespond('Câu hỏi')).text, 'Mình không thể hỗ trợ yêu cầu này.'); }
  finally { refusal.restore(); }
  const unicode = provider(() => completed([{ type: 'output_text', text: '😀'.repeat(4500) }]));
  try { assert.equal((await ai.aiRespond('Câu hỏi')).text, '😀'.repeat(4000)); }
  finally { unicode.restore(); }
});

test('the timeout covers reading the response body and network errors stay private', async () => {
  const timeout = config.aiTimeoutMs; config.aiTimeoutMs = 10;
  const fetch = mock.method(globalThis, 'fetch', async (_url, init) => new Response(new ReadableStream({
    start(controller) { init!.signal!.addEventListener('abort', () => controller.error(new Error('private-request-details')), { once: true }); },
  })));
  try { await assert.rejects(ai.aiRespond('Câu hỏi'), error => error instanceof ai.AiError && error.status === 504); }
  finally { config.aiTimeoutMs = timeout; fetch.mock.restore(); }
  const network = mock.method(globalThis, 'fetch', async () => { throw new Error('private-network-details'); });
  try { await assert.rejects(ai.aiRespond('Câu hỏi'), error => error instanceof ai.AiError && error.retryable && !error.message.includes('private')); }
  finally { network.mock.restore(); }
});

test('tool continuations resend the same instructions and preserve call IDs', async () => {
  let calls = 0, executions = 0;
  const runtime: AiToolRuntime = { context: 'Server-controlled PMS context', tools: [{ type: 'function', name: 'pms_quote', description: 'Quote', strict: false, parameters: { type: 'object', properties: {} } }],
    execute: async (name, args) => { executions++; assert.equal(name, 'pms_quote'); assert.deepEqual(args, { checkIn: '2027-01-01' }); return { ok: true, data: { totalPrice: 1000000 } }; } };
  const fetch = mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(String(init?.body)); calls++;
    assert.equal(body.instructions, expectedInstructions);
    assert.equal(body.parallel_tool_calls, false); assert.deepEqual(body.tools, runtime.tools);
    if (calls === 1) {
      assert.equal(body.input.at(-2).content, runtime.context);
      return functionCall('call-1', 'pms_quote', { checkIn: '2027-01-01' });
    }
    assert.equal(body.previous_response_id, 'response-call-1'); assert.equal(body.input.length, 1);
    assert.equal(body.input[0].call_id, 'call-1'); assert.equal(body.input[0].type, 'function_call_output');
    assert.equal(JSON.parse(body.input[0].output).data.totalPrice, 1000000);
    return completed([{ type: 'output_text', text: 'Tiền lịch 1.000.000đ' }]);
  });
  try { assert.equal((await ai.aiRespond('Báo giá', [], runtime)).text, 'Tiền lịch 1.000.000đ'); assert.equal(calls, 2); assert.equal(executions, 1); }
  finally { fetch.mock.restore(); }
});

test('server proposals and committed receipts bypass extra model generation', async () => {
  const runtime: AiToolRuntime = { context: 'PMS', tools: [], execute: async () => {
    runtime.finalReply = { text: 'Phương án đã được server kiểm tra. Bạn gửi Xác nhận.' }; return { confirmationRequired: true };
  } };
  let calls = 0;
  const fetch = mock.method(globalThis, 'fetch', async () => { calls++; return functionCall('proposal', 'pms_create_hold', {}); });
  try {
    assert.equal((await ai.aiRespond('Giữ lịch', [], runtime)).text, runtime.finalReply?.text); assert.equal(calls, 1);
    runtime.finalReply = { text: 'Kết quả đã commit' };
    assert.equal((await ai.aiRespond('Xác nhận', [], runtime)).text, 'Kết quả đã commit'); assert.equal(calls, 1);
  } finally { fetch.mock.restore(); }
});

test('a hallucinated guest count after "1 dem thoi" is rejected and cannot be published',async()=>{
 const {createReferenceTools}=await import('../src/modules/conversations/chat-tools');
 const history=[{role:'user' as const,content:'ngay mai con phong k'},
  {role:'assistant' as const,content:'Bạn muốn ở mấy đêm, và đoàn mình có tổng cộng bao nhiêu khách ạ?'}];
 const tools=createReferenceTools('1 dem thoi',history);
 let calls=0;
 const fetch=mock.method(globalThis,'fetch',async(_input,init)=>{
  const body=JSON.parse(String(init?.body));calls++;
  if(calls===1)return functionCall('duration-scenario','get_scenario',{scenario_id:'TH-2'});
  if(calls===2)return functionCall('invented-guests','update_scenario_state',{step_id:'TH-2:1',
   details:{check_in:'2026-12-18',check_out:'2026-12-19',guest_count:1}});
  assert.equal(JSON.parse(body.input[0].output).code,'GUEST_COUNT_NOT_PROVIDED');
  return completed([{type:'output_text',text:'Đêm 18/12/2026 còn trống cho 1 khách. Giá 1 đêm là 3.500.000đ, tiền cọc 1.750.000đ.'}]);
 });
 try{
  const response=await ai.aiRespond('1 dem thoi',history,tools);
  assert.equal(response.text,'Bạn cho Nhà biết đoàn mình có tổng cộng bao nhiêu khách ạ?');
  assert.equal(tools.scenarioState?.details.guest_count,undefined);assert.equal(calls,3);
 }finally{fetch.mock.restore();}
});

test('unbounded tool loops stop without another paid retry', async () => {
  let calls = 0;
  const runtime: AiToolRuntime = { context: 'PMS', tools: [], execute: async () => ({ ok: false, code: 'INVALID_ARGUMENTS' }) };
  const fetch = mock.method(globalThis, 'fetch', async () => { calls++; return functionCall('loop-' + calls, 'pms_quote', {}); });
  try { await assert.rejects(ai.aiRespond('Tra mãi', [], runtime), error => error instanceof ai.AiError && !error.retryable); assert.equal(calls, 12); }
  finally { fetch.mock.restore(); }
});
