import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // Upgrade only the original default label; preserve names chosen by administrators.
  for (const table of ['chatbot_settings', 'chatbot_trials']) {
    const rows = await knex(table).whereRaw("settings->>'name' = ?", ['CSKH Khách sạn Demo']);
    for (const row of rows) {
      const settings = { ...row.settings, name: 'CSKH Khách sạn' };
      const revision = row.revision + 1;
      await knex(table).where({ id: row.id }).update({ settings, revision, updated_by_name: 'Hệ thống', updated_at: knex.fn.now(),
        ...(table === 'chatbot_settings' ? { updated_by: null } : {}) });
      await knex('chatbot_settings_history').insert({ revision, trial_id: table === 'chatbot_trials' ? row.id : null,
        actor_id: null, actor_name: 'Hệ thống', previous_settings: row.settings, settings, changed_fields: JSON.stringify(['name']), document_change: false });
    }
  }
}

export async function down(): Promise<void> {
  // Display names are recorded in settings history and are not overwritten during rollback.
}
