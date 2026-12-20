import { Knex } from "knex"

export async function up(knex: Knex): Promise<void> {
    await knex.schema.createTable("ota_channels", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("listing_id").notNullable()
        table.text("provider").notNullable()
        table.string("import_ical_url", 2000).notNullable()
        table.string("export_token", 64).notNullable().unique()
        table.boolean("is_enabled").notNullable().defaultTo(true)
        table.timestamp("last_synced_at", { useTz: false }).nullable()
        table.text("last_sync_status").nullable()
        table.string("last_sync_error", 1000).nullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.foreign("listing_id", "fk_channel_listing").references("id").inTable("listings")
        table.index(["listing_id", "provider"], "idx_channel_listing")
    })

    await knex.raw(`
    ALTER TABLE ota_channels
    ADD CONSTRAINT chk_ota_provider
    CHECK (provider IN ('AIRBNB', 'BOOKING', 'AGODA', 'OTHER'))
  `)

    await knex.raw(`
    ALTER TABLE ota_channels
    ADD CONSTRAINT chk_ota_sync_status
    CHECK (last_sync_status IS NULL OR last_sync_status IN ('OK', 'FAILED'))
  `)

    await knex.schema.createTable("external_bookings", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("channel_id").notNullable()
        table.string("external_uid", 255).notNullable()
        table.date("start_date").notNullable()
        table.date("end_date").notNullable()
        table.text("status").notNullable().defaultTo("CONFIRMED")
        table.string("raw_summary", 1000).nullable()
        table.text("raw_payload").nullable()
        table.timestamp("last_seen_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.foreign("channel_id", "fk_ext_channel").references("id").inTable("ota_channels")

        table.unique(["channel_id", "external_uid"], { indexName: "uq_ext_uid" })
        table.index(["channel_id", "start_date", "end_date"], "idx_ext_dates")
    })

    await knex.raw(`
    ALTER TABLE external_bookings
    ADD CONSTRAINT chk_ext_booking_status
    CHECK (status IN ('CONFIRMED', 'CANCELLED'))
  `)

    await knex.schema.createTable("incidents", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("listing_id").notNullable()
        table.text("severity").notNullable().defaultTo("MEDIUM")
        table.text("status").notNullable().defaultTo("OPEN")
        table.text("type").notNullable().defaultTo("OVERLAP")
        table.string("message", 1000).notNullable()
        table.text("context_json").nullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.foreign("listing_id", "fk_inc_listing").references("id").inTable("listings")
        table.index(["listing_id", "status", "created_at"], "idx_inc_listing_status")
    })

    await knex.raw(`
    ALTER TABLE incidents
    ADD CONSTRAINT chk_inc_severity
    CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH'))
  `)

    await knex.raw(`
    ALTER TABLE incidents
    ADD CONSTRAINT chk_inc_status
    CHECK (status IN ('OPEN', 'ACKED', 'RESOLVED'))
  `)

    await knex.raw(`
    ALTER TABLE incidents
    ADD CONSTRAINT chk_inc_type
    CHECK (type IN ('OVERLAP', 'OTA_DESYNC', 'UNKNOWN'))
  `)
}

export async function down(knex: Knex): Promise<void> {
    await knex.schema.dropTableIfExists("incidents")
    await knex.schema.dropTableIfExists("external_bookings")
    await knex.schema.dropTableIfExists("ota_channels")
}