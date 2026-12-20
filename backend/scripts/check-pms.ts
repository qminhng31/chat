import { env } from '../src/config/env';
import { PmsClient, PmsError } from '../src/modules/pms/client';
import { toolDefinitions, pmsScopes, type PmsScope } from '../src/modules/pms/contracts';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (date: string, n: number) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

async function main() {
  const missing = [!env.pmsListingUrl && 'PMS_LISTING_URL', !env.pmsApiKey && 'PMS_API_KEY'].filter(Boolean);
  if (missing.length) { console.log(JSON.stringify({ ok: false, missing })); process.exitCode = 1; return; }
  const scopes = env.pmsScopes.filter((value): value is PmsScope => pmsScopes.includes(value as PmsScope));
  const client = new PmsClient({ listingUrl: env.pmsListingUrl, apiKey: env.pmsApiKey, timeoutMs: env.pmsTimeoutMs });
  console.log(JSON.stringify({ listingUrl: client.listingUrl, writesEnabled: env.pmsWritesEnabled,
    tools: toolDefinitions(scopes, env.pmsWritesEnabled, true).map(tool => tool.name), checkMode: 'read_only' }));
  const from = today(), to = addDays(from, 7);
  for (const endpoint of ['availability', 'rates'] as const) {
    try {
      const result = await client.request({ method: 'GET', path: `/${endpoint}?from=${from}&to=${to}` });
      if (!Array.isArray(result.data.days)) throw new PmsError('INVALID_PMS_RESPONSE');
      console.log(JSON.stringify({ endpoint, ok: true, status: result.status, days: result.data.days.length,
        ...(endpoint === 'rates' ? { missingRates: result.data.days.filter((day: any) => day.amount === null).length } : {}) }));
    } catch (error) { report(endpoint, error); }
  }
  for (const [endpoint, body] of [
    ['/quotes', { checkIn: from, checkOut: addDays(from, 1) }],
    ['/availability/search', { from, to, nights: 1, limit: 2 }],
  ] as const) {
    try {
      const result = await client.request({ method: 'POST', path: endpoint, body });
      const valid = endpoint === '/quotes' ? typeof result.data.totalPrice === 'number' &&
        typeof result.data.depositAmount === 'number' && result.data.priceScope === 'CALENDAR_ONLY' :
        Array.isArray(result.data.suggestions) && Array.isArray(result.data.unresolved);
      if (!valid) throw new PmsError('INVALID_PMS_RESPONSE');
      console.log(JSON.stringify({ endpoint, ok: true, status: result.status,
        ...(endpoint === '/quotes' ? { priceScope: result.data.priceScope, available: result.data.available } :
          { suggestions: result.data.suggestions.length, unresolved: result.data.unresolved.length }) }));
    } catch (error) { report(endpoint, error); }
  }
}
function report(endpoint: string, error: unknown) {
  console.log(JSON.stringify({ endpoint, ok: false, code: error instanceof PmsError ? error.code : 'CHECK_FAILED',
    ...(error instanceof PmsError ? { status: error.status } : {}) }));
  process.exitCode = 1;
}
main().catch(() => { console.log(JSON.stringify({ ok: false, code: 'PMS_CONFIGURATION_ERROR' })); process.exitCode = 1; });
