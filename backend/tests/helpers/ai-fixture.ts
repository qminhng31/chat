import { mock } from 'node:test';

// Intercept only the upstream provider; requests to our API and SSE streams remain real.
export function installAiFixture() {
  const originalFetch = globalThis.fetch;
  const calls: { headers: Headers; body: any }[] = [];
  const replacement = mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    if (url !== 'https://api.openai.com/v1/responses') {
      const target = new URL(url);
      if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) throw new Error('Unexpected external request in AI fixture');
      return originalFetch(input, init);
    }
    const body = JSON.parse(String(init?.body));
    calls.push({ headers: new Headers(init?.headers), body });
    if (body.tool_choice?.name === 'get_scenario') return Response.json({
      id: 'fixture-scenario-response-' + calls.length, status: 'completed', output: [{
        type: 'function_call', call_id: 'fixture-scenario-call-' + calls.length, name: 'get_scenario',
        arguments: JSON.stringify({ scenario_id: 'TH-1' }),
      }],
    });
    return Response.json({ status: 'completed', output: [
      { type: 'reasoning', summary: [] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Câu trả lời từ AI' }] },
    ] });
  });
  return { calls, restore: () => replacement.mock.restore() };
}
