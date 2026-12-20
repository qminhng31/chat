import { Knex } from "knex"

export async function up(knex: Knex): Promise<void> {
    await knex.schema.createTable("agent_requests", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("listing_id").notNullable()
        table.specificType("agent_user_code", "char(5)").notNullable()
        table.text("request_type").notNullable()
        table.date("date_from").notNullable()
        table.date("date_to").notNullable()
        table.string("guest_name", 150).nullable()
        table.string("guest_phone", 50).nullable()
        table.smallint("guest_count").nullable()
        table.bigInteger("total_price").nullable()
        table.bigInteger("deposit_amount").nullable()
        table.string("note", 500).nullable()
        table.text("status").notNullable().defaultTo("PENDING")
        table.specificType("reviewed_by_user_code", "char(5)").nullable()
        table.timestamp("reviewed_at", { useTz: false }).nullable()
        table.string("review_note", 500).nullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.foreign("listing_id", "fk_req_listing").references("id").inTable("listings")
        table.foreign("agent_user_code", "fk_req_agent").references("code").inTable("users")
        table.foreign("reviewed_by_user_code", "fk_req_reviewer").references("code").inTable("users")

        table.index(["listing_id", "status"], "idx_req_listing_status")
        table.index(["agent_user_code"], "idx_req_agent")
        table.index(["listing_id", "date_from", "date_to"], "idx_req_dates")
        table.index(["reviewed_by_user_code"], "idx_req_reviewed_by")
    })

    await knex.raw(`
    ALTER TABLE agent_requests
    ADD CONSTRAINT chk_req_type
    CHECK (request_type IN ('BOOKING', 'DEPOSIT_HOLD'))
  `)

    await knex.raw(`
    ALTER TABLE agent_requests
    ADD CONSTRAINT chk_req_status
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'))
  `)

    await knex.schema.createTable("bookings", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("listing_id").notNullable()
        table.text("source").notNullable()
        table.string("source_ref", 255).nullable()
        table.text("status").notNullable().defaultTo("CONFIRMED")
        table.date("checkin").notNullable()
        table.date("checkout").notNullable()
        table.string("guest_name", 255).nullable()
        table.string("guest_phone", 50).nullable()
        table.smallint("guest_count").nullable()
        table.string("note", 1000).nullable()
        table.specificType("created_by_user_code", "char(5)").nullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.foreign("listing_id", "fk_booking_listing").references("id").inTable("listings")
        table.foreign("created_by_user_code", "fk_booking_creator_code").references("code").inTable("users")

        table.index(["listing_id", "checkin", "checkout"], "idx_booking_listing_dates")
    })

    await knex.raw(`
    ALTER TABLE bookings
    ADD CONSTRAINT chk_booking_source
    CHECK (source IN ('DIRECT', 'AGENT', 'OTA'))
  `)

    await knex.raw(`
    ALTER TABLE bookings
    ADD CONSTRAINT chk_booking_status
    CHECK (status IN ('CONFIRMED', 'CANCELLED'))
  `)

    await knex.schema.createTable("holds", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("listing_id").notNullable()
        table.specificType("agent_user_code", "char(5)").notNullable()
        table.text("status").notNullable().defaultTo("HOLD")
        table.date("checkin").notNullable()
        table.date("checkout").notNullable()
        table.timestamp("expires_at", { useTz: false }).notNullable()
        table.string("note", 1000).nullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.foreign("listing_id", "fk_hold_listing").references("id").inTable("listings")
        table.foreign("agent_user_code", "fk_hold_agent_code").references("code").inTable("users")

        table.index(["listing_id", "checkin", "checkout"], "idx_hold_listing_dates")
        table.index(["status", "expires_at"], "idx_hold_expires")
    })

    await knex.raw(`
    ALTER TABLE holds
    ADD CONSTRAINT chk_hold_status
    CHECK (status IN ('HOLD', 'CONFIRMED', 'CANCELLED', 'EXPIRED'))
  `)

    await knex.schema.createTable("blocks", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("listing_id").notNullable()
        table.text("status").notNullable().defaultTo("BLOCKED")
        table.date("start_date").notNullable()
        table.date("end_date").notNullable()
        table.string("reason", 500).nullable()
        table.specificType("created_by_user_code", "char(5)").notNullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.foreign("listing_id", "fk_block_listing").references("id").inTable("listings")
        table.foreign("created_by_user_code", "fk_block_creator_code").references("code").inTable("users")

        table.index(["listing_id", "start_date", "end_date"], "idx_block_listing_dates")
    })

    await knex.raw(`
    ALTER TABLE blocks
    ADD CONSTRAINT chk_block_status
    CHECK (status IN ('BLOCKED', 'CANCELLED'))
  `)

    await knex.schema.createTable("inventory_nights", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("listing_id").notNullable()
        table.date("inventory_date").notNullable()
        table.text("status").notNullable().defaultTo("AVAILABLE")
        table.text("ref_type").notNullable().defaultTo("NONE")
        table.bigInteger("ref_id").nullable()
        table.timestamp("hold_until", { useTz: false }).nullable()
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.foreign("listing_id", "fk_inv_listing").references("id").inTable("listings")

        table.unique(["listing_id", "inventory_date"], {
            indexName: "uq_inventory",
        })
        table.index(["listing_id", "status", "inventory_date"], "idx_listing_status_date")
        table.index(["hold_until"], "idx_hold_until")
        table.index(["ref_type", "ref_id"], "idx_ref")
    })

    await knex.raw(`
    ALTER TABLE inventory_nights
    ADD CONSTRAINT chk_inventory_status
    CHECK (status IN ('AVAILABLE', 'HOLD', 'CONFIRMED', 'BLOCKED'))
  `)

    await knex.raw(`
    ALTER TABLE inventory_nights
    ADD CONSTRAINT chk_inventory_ref_type
    CHECK (ref_type IN ('NONE', 'HOLD', 'BOOKING', 'BLOCK'))
  `)
}

export async function down(knex: Knex): Promise<void> {
    await knex.schema.dropTableIfExists("inventory_nights")
    await knex.schema.dropTableIfExists("blocks")
    await knex.schema.dropTableIfExists("holds")
    await knex.schema.dropTableIfExists("bookings")
    await knex.schema.dropTableIfExists("agent_requests")
}