import type { ChatMessage, PendingMessage } from '../src/modules/conversations/contracts';

export interface StreamEvent { event: string; data: string; id?: string; }
export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';

// Handles UTF-8 and CR/LF boundaries split across network chunks.
export async function readEventStream(response: Response, onEvent: (event: StreamEvent) => void, onActivity = () => {}) {
  if (!response.body) throw new Error('Missing event stream');
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = '', data: string[] = [], event = '', id: string | undefined, size = 0;
  function line(value: string) {
    if (value === '') {
      if (data.length) onEvent({ event: event || 'message', data: data.join('\n'), ...(id !== undefined ? {id} : {}) });
      data = []; event = ''; id = undefined; size = 0; return;
    }
    if (value.startsWith(':')) return;
    size += value.length;
    if (size > 65536) throw new Error('Event is too large');
    const colon = value.indexOf(':');
    const field = colon < 0 ? value : value.slice(0,colon);
    let content = colon < 0 ? '' : value.slice(colon + 1);
    if (content.startsWith(' ')) content = content.slice(1);
    if (field === 'data') data.push(content);
    if (field === 'event') event = content;
    if (field === 'id' && !content.includes('\0')) id = content;
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (!done) onActivity();
      buffer += decoder.decode(value, {stream:!done});
      while (true) {
        const index = buffer.search(/[\r\n]/);
        if (index < 0 || (!done && buffer[index] === '\r' && index === buffer.length - 1)) break;
        const width = buffer[index] === '\r' && buffer[index + 1] === '\n' ? 2 : 1;
        const text = buffer.slice(0,index); buffer = buffer.slice(index + width); line(text);
      }
      if (buffer.length > 65536) throw new Error('Event line is too large');
      if (done) break;
    }
    // Incomplete frames are replayed on reconnect, never acknowledged locally.
  } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
}

class AuthRequired extends Error {}
export function connectEventStream(options: {
  url: string; cursor: string; headers: () => Record<string,string>;
  onEvent: (event: StreamEvent) => void; onStatus: (status: ConnectionStatus) => void;
  onUnauthorized: () => Promise<boolean>; onFatal?: () => void;
}) {
  const lifetime = new AbortController();
  let cursor = options.cursor;
  const pause = (ms: number) => new Promise<void>(resolve => {
    const finish = () => { clearTimeout(timer); lifetime.signal.removeEventListener('abort',finish); resolve(); };
    const timer = setTimeout(finish,ms);
    lifetime.signal.addEventListener('abort',finish,{once:true});
    if (lifetime.signal.aborted) finish();
  });
  async function run() {
    let delay = 1500;
    options.onStatus('connecting');
    while (!lifetime.signal.aborted) {
      const request = new AbortController(), abort = () => request.abort();
      lifetime.signal.addEventListener('abort',abort,{once:true});
      let watchdog: ReturnType<typeof setTimeout>;
      const activity = () => { clearTimeout(watchdog); watchdog = setTimeout(abort,45000); };
      activity();
      try {
        const response = await fetch(options.url, { headers: { ...options.headers(), 'Last-Event-ID': cursor, Accept:'text/event-stream' }, cache:'no-store', signal:request.signal });
        if (response.status === 401) throw new AuthRequired();
        if (response.status === 400) { options.onStatus('closed'); options.onFatal?.(); return; }
        if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('Stream unavailable');
        options.onStatus('connected'); delay = 1500;
        await readEventStream(response, event => {
          if (event.event === 'auth.required') throw new AuthRequired();
          options.onEvent(event);
          if (event.id && /^\d+$/.test(event.id)) cursor = event.id;
        },activity);
      } catch (error) {
        if (lifetime.signal.aborted) return;
        if (error instanceof AuthRequired) {
          const retry = await options.onUnauthorized().catch(()=>false);
          if (!retry) { options.onStatus('closed'); return; }
        }
      } finally { clearTimeout(watchdog!); request.abort(); lifetime.signal.removeEventListener('abort',abort); }
      if (!lifetime.signal.aborted) { options.onStatus('reconnecting'); await pause(delay); delay = Math.min(delay * 2,10000); }
    }
  }
  void run();
  return () => lifetime.abort();
}

export function mergeMessages(...groups: ChatMessage[][]): ChatMessage[] {
  const unique = new Map<string,ChatMessage>();
  for (const group of groups) for (const message of group) unique.set(message.id,message);
  return [...unique.values()].sort((a,b)=>a.sequence - b.sequence);
}
export function readPending(key: string): PendingMessage[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter(item => item && typeof item.clientMessageId === 'string' && typeof item.body === 'string' && item.body.length <= 4000 && typeof item.createdAt === 'string')
      .slice(-20).map(item => ({...item,status:'failed'}));
  } catch { return []; }
}
export function persistPending(key: string, items: PendingMessage[]) {
  try { if (items.length) localStorage.setItem(key,JSON.stringify(items)); else localStorage.removeItem(key); } catch { /* Retain in memory if storage is unavailable. */ }
}
