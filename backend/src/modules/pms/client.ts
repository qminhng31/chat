import { setTimeout as sleep } from 'node:timers/promises';
import { createHash } from 'node:crypto';

const cooldowns=new Map<string,number>();

export interface PmsConfig { listingUrl: string; apiKey: string; timeoutMs: number; }
export interface PmsRequest { method: 'GET'|'POST'|'PATCH'; path: string; body?: Record<string,unknown>; version?: number; idempotencyKey?: string; }
export interface PmsResult { data: Record<string, any>; status: number; requestId?: string; replayed: boolean; }
const codes = new Set(['PRICE_CHANGED','AVAILABILITY_CHANGED','CONFLICT','RATES_NOT_CONFIGURED','DEPOSIT_NOT_CONFIGURED',
  'PAYMENT_VERIFICATION_REQUIRED','HOLD_STATE_CHANGED','RESERVATION_CANCELLED','EXTERNAL_ID_CONFLICT','IDEMPOTENCY_CONFLICT',
  'RESERVATION_AMBIGUOUS','STAFF_REVIEW_REQUIRED','STAY_ALREADY_STARTED','STAY_ALREADY_ENDED',
  'INVALID_API_KEY','INSUFFICIENT_SCOPE','LISTING_NOT_FOUND','LISTING_DISABLED','INVALID_DATE_RANGE',
  'VALIDATION_ERROR','VERSION_CONFLICT','RATE_LIMITED','RESERVATION_NOT_FOUND','PRICE_OUT_OF_RANGE',
  'PAYMENT_IN_PROGRESS','PAYMENT_NOT_FOUND','PAYMENT_STATE_CHANGED','PAYMENT_AMOUNT_UNKNOWN']);
export class PmsError extends Error {
  constructor(public code: string, public status=502, public uncertain=false, public requestId?:string, public retryAfterMs=0) {
    super(code); this.name='PmsError';
  }
}
export function normalizeListingUrl(value: string): string {
  const url=new URL(value);
  if (url.username || url.password || url.search || url.hash ||
      !/^https?:$/.test(url.protocol) || !/\/external\/v1\/listings\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) throw new Error('PMS_LISTING_URL không hợp lệ.');
  if (url.protocol==='http:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('PMS cần HTTPS; HTTP chỉ dùng localhost.');
  return url.href.replace(/\/$/,'');
}

export class PmsClient {
  readonly listingUrl: string;
  private readonly quotaKey:string;
  constructor(private config:PmsConfig, private transport:typeof fetch=(...args)=>fetch(...args)) {
    this.listingUrl=normalizeListingUrl(config.listingUrl);
    this.quotaKey=createHash('sha256').update(config.apiKey).digest('hex');
  }
  async request(request:PmsRequest, signal?:AbortSignal):Promise<PmsResult> {
    const remaining=(cooldowns.get(this.quotaKey)||0)-Date.now();
    if(remaining>0)throw new PmsError('PMS_HTTP_ERROR',429,false,undefined,remaining);
    if (!/^\/(?:availability(?:\/search)?|rates|quotes|holds(?:\/[A-Za-z0-9_-]+(?:\/(?:cancel|payments))?)?|reservations(?:\/lookup|\/[A-Za-z0-9_-]+(?:\/(?:cancel|payments))?)?|booking-requests(?:\/[A-Za-z0-9_-]+)?|payments\/[A-Za-z0-9_-]+)(?:\?[^#]*)?$/.test(request.path)) throw new PmsError('INVALID_PMS_PATH',400);
    if (request.idempotencyKey && !/^[A-Za-z0-9_-]{1,128}$/.test(request.idempotencyKey)) throw new PmsError('INVALID_IDEMPOTENCY_KEY',400);
    const body=request.body===undefined ? undefined : JSON.stringify(request.body);
    if (body && Buffer.byteLength(body)>64*1024) throw new PmsError('PMS_BODY_TOO_LARGE',413);
    const writable=request.method!=='GET' && !['/quotes','/availability/search','/reservations/lookup'].includes(request.path);
    if (writable && !request.idempotencyKey) throw new PmsError('IDEMPOTENCY_REQUIRED',400);
    const headers:Record<string,string>={Authorization:`Bearer ${this.config.apiKey}`,'Content-Type':'application/json'};
    if (request.idempotencyKey) headers['Idempotency-Key']=request.idempotencyKey;
    if (request.version!==undefined) {
      if (!Number.isSafeInteger(request.version)||request.version<1) throw new PmsError('INVALID_VERSION',400);
      headers['If-Match']=`"${request.version}"`;
    }
    let uncertainAttempt=false;
    for (let attempt=0;attempt<3;attempt++) {
      const wait=(cooldowns.get(this.quotaKey)||0)-Date.now();
      if(wait>0)throw new PmsError('PMS_HTTP_ERROR',429,uncertainAttempt,undefined,wait);
      const timeout=AbortSignal.timeout(this.config.timeoutMs);
      const requestSignal=signal ? AbortSignal.any([signal,timeout]) : timeout;
      try {
        const response=await this.transport(this.listingUrl+request.path,{method:request.method,headers,body,signal:requestSignal,redirect:'error'});
        const requestId=response.headers.get('x-request-id') || undefined;
        if(response.headers.get('ratelimit-remaining')==='0'){
          const reset=Number(response.headers.get('ratelimit-reset'))*1000;
          if(Number.isFinite(reset)&&reset>Date.now())cooldowns.set(this.quotaKey,reset);
        }
        if (!response.ok) {
          const raw=await response.json().catch(()=>null) as any;
          const candidate=raw?.error?.code || raw?.code;
          const retryAfter=response.headers.get('retry-after');
          const retryMs=retryAfter ? Math.max(0,Number.isFinite(Number(retryAfter))?Number(retryAfter)*1000:Date.parse(retryAfter)-Date.now()) : 0;
          uncertainAttempt ||= writable && response.status>=500;
          const error=new PmsError(codes.has(candidate)?candidate:'PMS_HTTP_ERROR',response.status,uncertainAttempt,requestId,Number.isFinite(retryMs)?retryMs:0);
          if(response.status===429&&error.retryAfterMs>0)cooldowns.set(this.quotaKey,Date.now()+error.retryAfterMs);
          // Rate-limited calls return the wait time, rather than looping inside the model turn.
          if (response.status>=500 && attempt<2) {await sleep(200*2**attempt,undefined,{signal});continue;}
          throw error;
        }
        const raw=await response.text();
        if (Buffer.byteLength(raw)>256*1024) throw new PmsError('INVALID_PMS_RESPONSE',502,writable,requestId);
        const result=JSON.parse(raw);
        if (!result || typeof result.data!=='object' || !result.data || Array.isArray(result.data)) throw new PmsError('INVALID_PMS_RESPONSE',502,writable,requestId);
        return {data:result.data,status:response.status,requestId:requestId || result.meta?.requestId,
          replayed:response.headers.get('idempotency-replayed')==='true'};
      } catch(error) {
        if (error instanceof PmsError) {error.uncertain ||= uncertainAttempt;throw error;}
        uncertainAttempt ||= writable;
        if (signal?.aborted || attempt===2) throw new PmsError('PMS_CONNECTION_ERROR',504,writable);
        await sleep(200*2**attempt,undefined,{signal}).catch(()=>{throw new PmsError('PMS_CONNECTION_ERROR',504,writable);});
      }
    }
    throw new PmsError('PMS_CONNECTION_ERROR',504,writable);
  }
}
