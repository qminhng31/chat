import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Knex } from 'knex';
import type { ChatAttachment } from '../conversations/contracts';
import { PmsError } from './client';

const id = z.union([z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), z.number().int().nonnegative()]).transform(String);
export const paymentSchema = z.object({
  id: z.uuid(), provider: z.literal('MOCK'),
  status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED']),
  purpose: z.enum(['DEPOSIT', 'BALANCE']), amount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  currency: z.literal('VND'),
  qr: z.object({ code: z.string().max(256), imageUrl: z.string().max(65536).regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/) }).strict().nullable(),
  holdId: id.nullable(), reservationId: id.nullable(),
  errorCode: z.string().max(100).nullable().optional(),
});
export const paymentEventSchema = z.object({
  id: z.uuid(), type: z.literal('payment.succeeded'), createdAt: z.iso.datetime(),
  data: z.object({
    listingId: id, externalId: id, holdId: id.nullable(), reservationId: id.nullable(),
    paymentId: z.uuid(), provider: z.literal('MOCK'), purpose: z.enum(['DEPOSIT', 'BALANCE']),
    amount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), currency: z.literal('VND'),
    status: z.literal('SUCCEEDED'), requiresReview: z.boolean(),
  }),
});
export type PaymentEvent = z.infer<typeof paymentEventSchema>;
export type Payment = z.infer<typeof paymentSchema>;

export function paymentQrAvailable(payment: Pick<Payment, 'status' | 'qr'>): boolean {
  return payment.status === 'PENDING' && !!payment.qr;
}

export function paymentPollingComplete(payment: Pick<Payment, 'status'>): boolean {
  return payment.status !== 'PENDING';
}

export function paymentQrAttachment(raw: unknown): ChatAttachment[] {
  if (!raw) return [];
  const payment = projectPayment(raw);
  if (!paymentQrAvailable(payment)) return [];
  return [{ id: payment.id, kind: 'image', name: 'QR thanh toán mock', mimeType: 'image/png',
    size: Buffer.from(payment.qr!.imageUrl.split(',')[1]!, 'base64').length,
    url: `/api/media/payments/${payment.id}` }];
}

/** The model only needs payment facts; QR bytes are sent as a server attachment. */
export function paymentSummary(raw: unknown) {
  const { qr, ...payment } = projectPayment(raw);
  return { ...payment, qrAvailable: !!qr };
}

/** Called inside the same transaction that publishes the customer-visible message. */
export async function markPaymentQrsSent(trx: Knex.Transaction, conversationId: string, attachments: readonly ChatAttachment[] = []) {
  const ids = attachments.filter(file => file.url === `/api/media/payments/${file.id}`).map(file => file.id);
  if (ids.length) await trx('pms_payments').where({ conversation_id: conversationId }).whereIn('id', ids)
    .whereNull('qr_sent_at').update({ qr_sent_at: new Date() });
}

export function verifyHostamiSignature(secret: string, header: string, body: Buffer, now = Date.now()): boolean {
  const match = /^t=(\d{1,12}),v1=([a-fA-F0-9]{64})$/.exec(header);
  if (!secret || !match || Math.abs(Math.floor(now / 1000) - Number(match[1])) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${match[1]}.`).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(match[2]!, 'hex'));
}

export function projectPayment(raw: unknown) {
  const parsed = paymentSchema.safeParse(raw);
  if (!parsed.success) throw new PmsError('INVALID_PMS_RESPONSE');
  const payment = parsed.data;
  if (payment.qr) {
    const expected = `HOSTAMI:MOCK:${payment.id}:VND:${payment.amount}`;
    const bytes = Buffer.from(payment.qr.imageUrl.split(',')[1]!, 'base64');
    if (payment.qr.code !== expected || bytes.length > 49152 ||
      bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new PmsError('INVALID_PAYMENT_QR');
  }
  return payment.status === 'PENDING' ? payment : { ...payment, qr: null };
}

/** Capture only payments returned for a resource this conversation already owns. */
export async function rememberPayment(trx: Knex | Knex.Transaction, conversationId: string, listingUrl: string,
  raw: unknown, externalId: unknown) {
  if (!raw) return;
  const payment = projectPayment(raw);
  const external = id.parse(externalId);
  const existing = await trx('pms_payments').where({ id: payment.id }).first();
  if (existing && (existing.conversation_id !== conversationId || existing.listing_url !== listingUrl ||
    existing.external_id !== external || existing.payment.amount !== payment.amount || existing.payment.purpose !== payment.purpose ||
    existing.hold_id !== payment.holdId || existing.reservation_id && existing.reservation_id !== payment.reservationId)) {
    throw new PmsError('PAYMENT_MISMATCH', 409);
  }
  const snapshot=existing?.payment.status==='SUCCEEDED'?existing.payment:payment;
  await trx('pms_payments').insert({ id: payment.id, conversation_id: conversationId, listing_url: listingUrl,
    external_id: external, hold_id: payment.holdId, reservation_id: payment.reservationId, payment, qr: payment.qr,
  }).onConflict('id').merge({ payment:snapshot, ...(payment.qr ? {qr:payment.qr} : {}) });
  await trx('pms_resources').insert({ conversation_id: conversationId, listing_url: listingUrl,
    kind: 'PAYMENT', resource_id: payment.id,
  }).onConflict(['conversation_id', 'kind', 'resource_id']).ignore();
}
