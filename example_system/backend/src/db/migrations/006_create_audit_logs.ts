import { Knex } from "knex"

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`CREATE EXTENSION IF NOT EXISTS pg_trgm`)

  await knex.schema.createTable("audit_logs", (table) => {
    table.bigIncrements("id").primary()
    table.string("trace_id", 64).notNullable()
    table.text("actor_type").notNullable()
    table.specificType("actor_user_code", "char(5)").nullable()
    table.string("actor_full_name", 255).nullable()
    table.string("actor_role_on_listing", 50).nullable()
    table.bigInteger("listing_id").nullable()
    table.string("action", 100).notNullable()
    table.string("action_label", 150).nullable()
    table.string("entity_type", 50).notNullable()
    table.bigInteger("entity_id").nullable()
    table.text("payload_json").nullable()

    table.text("actor_user_code_search").nullable()
    table.text("actor_full_name_search").nullable()
    table.text("action_label_search").nullable()
    table.text("detail_search").nullable()

    table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

    table
      .foreign("actor_user_code", "fk_audit_actor_code")
      .references("code")
      .inTable("users")

    table.index(["listing_id", "actor_user_code"], "idx_audit_listing_actor")
    table.index(["listing_id", "action"], "idx_audit_listing_action")
    table.index(["trace_id"], "idx_audit_trace")
  })

  await knex.raw(`
        ALTER TABLE audit_logs
        ADD CONSTRAINT chk_audit_actor_type
        CHECK (actor_type IN ('USER', 'SYSTEM'))
    `)

  await knex.raw(`
        CREATE INDEX idx_audit_listing_time
        ON audit_logs (listing_id, created_at DESC)
    `)

  await knex.raw(`
        CREATE INDEX idx_audit_created_at
        ON audit_logs (created_at DESC)
    `)

  await knex.raw(`
        CREATE INDEX idx_audit_actor_user_code_search_trgm
        ON audit_logs
        USING GIN (actor_user_code_search gin_trgm_ops)
    `)

  await knex.raw(`
        CREATE INDEX idx_audit_actor_full_name_search_trgm
        ON audit_logs
        USING GIN (actor_full_name_search gin_trgm_ops)
    `)

  await knex.raw(`
        CREATE INDEX idx_audit_action_label_search_trgm
        ON audit_logs
        USING GIN (action_label_search gin_trgm_ops)
    `)

  await knex.raw(`
        CREATE INDEX idx_audit_detail_search_trgm
        ON audit_logs
        USING GIN (detail_search gin_trgm_ops)
    `)
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`DROP INDEX IF EXISTS idx_audit_detail_search_trgm`)
  await knex.raw(`DROP INDEX IF EXISTS idx_audit_action_label_search_trgm`)
  await knex.raw(`DROP INDEX IF EXISTS idx_audit_actor_full_name_search_trgm`)
  await knex.raw(`DROP INDEX IF EXISTS idx_audit_actor_user_code_search_trgm`)
  await knex.raw(`DROP INDEX IF EXISTS idx_audit_created_at`)
  await knex.raw(`DROP INDEX IF EXISTS idx_audit_listing_time`)

  await knex.schema.dropTableIfExists("audit_logs")
}