import type { Knex } from 'knex';

export async function up(k: Knex): Promise<void> {
  await k.schema.alterTable('pms_payments', t => {
    t.renameColumn('link_sent_at', 'qr_sent_at');
    // Keep the sent image available in conversation history after payment succeeds.
    t.jsonb('qr').nullable();
  });
  // A delivered legacy link does not mean the new QR has been sent.
  await k('pms_payments').whereNull('processed_at').update({qr_sent_at:null});
}

export async function down(k: Knex): Promise<void> {
  await k.schema.alterTable('pms_payments', t => {
    t.renameColumn('qr_sent_at', 'link_sent_at');
    t.dropColumn('qr');
  });
}
