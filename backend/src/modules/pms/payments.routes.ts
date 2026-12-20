import express from 'express';
import { db } from '../../config/db';
import { env } from '../../config/env';
import { normalizeListingUrl } from './client';
import { paymentEventSchema, verifyHostamiSignature } from './payments';

export const paymentWebhookRoutes = express.Router();
export const paymentMediaRoutes = express.Router();
paymentMediaRoutes.get('/:paymentId', async (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.paymentId)) { res.sendStatus(404); return; }
  const row = await db('pms_payments').select('qr').where({id:req.params.paymentId}).first();
  if (!row?.qr?.imageUrl) { res.sendStatus(404); return; }
  res.type('png').send(Buffer.from(row.qr.imageUrl.split(',')[1], 'base64'));
});
paymentWebhookRoutes.post('/payments', express.raw({ type: 'application/json', limit: '64kb', inflate: false }), async (req, res) => {
  if (!env.hostamiCallbackSecret || !env.pmsListingUrl) { res.sendStatus(503); return; }
  if (!Buffer.isBuffer(req.body) || !verifyHostamiSignature(env.hostamiCallbackSecret, req.get('x-hostami-signature') || '', req.body)) {
    res.sendStatus(401); return;
  }
  let raw: unknown;
  try { raw = JSON.parse(req.body.toString('utf8')); } catch { res.sendStatus(400); return; }
  const parsed = paymentEventSchema.safeParse(raw);
  if (!parsed.success || parsed.data.id !== req.get('x-hostami-event-id') ||
    parsed.data.data.listingId !== normalizeListingUrl(env.pmsListingUrl).split('/').at(-1)) {
    res.sendStatus(400); return;
  }
  try {
    await db.transaction(async trx => {
      await trx('pms_payment_events').insert({ id: parsed.data.id, payload: parsed.data }).onConflict('id').ignore();
      await trx('pms_payments').where({ id:parsed.data.data.paymentId, listing_url:normalizeListingUrl(env.pmsListingUrl) })
        .update({next_attempt_at:new Date()});
    });
    res.sendStatus(204);
  } catch { res.sendStatus(503); }
});
