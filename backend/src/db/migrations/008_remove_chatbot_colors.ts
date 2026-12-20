import type { Knex } from 'knex';

export async function up(knex:Knex):Promise<void>{
  const withoutColors=(column:string)=>knex.raw('?? - ? - ?',[column,'primaryColor','backgroundColor']);
  for(const table of ['chatbot_settings','chatbot_trials']){
    await knex(table).update({settings:withoutColors('settings')});
  }
  await knex('chatbot_settings_history').update({
    previous_settings:withoutColors('previous_settings'),
    settings:withoutColors('settings'),
    changed_fields:withoutColors('changed_fields'),
  });
}

export async function down(_knex:Knex):Promise<void>{
  // Removed color preferences cannot be reconstructed; settings use UI defaults.
}
