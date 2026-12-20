import { Knex } from "knex"

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("listings", (table) => {
    table.bigIncrements("id").primary()
    table.specificType("host_user_code", "char(5)").notNullable()
    table.specificType("contact_user_code", "char(5)").notNullable()
    table.string("name", 255).notNullable()
    table.string("address", 500).nullable()
    table.string("location_link", 1024).nullable()
    table.string("primary_image_object_key", 500).nullable()

    table.smallint("capacity").notNullable().defaultTo(1)
    table.string("check_in_time", 5).notNullable()
    table.string("check_out_time", 5).notNullable()
    table.smallint("minimum_nights").notNullable().defaultTo(1)
    table.smallint("maximum_nights").notNullable().defaultTo(30)
    table.smallint("parking_slot_count").notNullable().defaultTo(0)
    table.smallint("bedroom_count").notNullable().defaultTo(0)
    table.smallint("bathroom_count").notNullable().defaultTo(0)
    table.text("bedroom_config").nullable()
    table.boolean("has_swimming_pool").notNullable().defaultTo(false)
    table.boolean("has_kitchen").notNullable().defaultTo(false)
    table.boolean("has_kitchen_utensils").notNullable().defaultTo(false)
    table.boolean("has_dining_utensils").notNullable().defaultTo(false)
    table.boolean("has_washing_machine").notNullable().defaultTo(false)
    table.boolean("allows_pets").notNullable().defaultTo(false)
    table.text("note").nullable()

    table.text("payment_type").notNullable().defaultTo("MANUAL")
    table.string("payment_info", 500).nullable()
    table.string("payment_info_image_object_key", 500).nullable()

    table.smallint("booking_deposit_percent").notNullable().defaultTo(0)
    table.smallint("hold_deposit_percent").notNullable().defaultTo(0)
    table.smallint("default_commission_percent").notNullable().defaultTo(0)

    table.string("timezone", 64).notNullable().defaultTo("Asia/Ho_Chi_Minh")
    table.text("status").notNullable().defaultTo("ACTIVE")

    table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
    table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

    table
      .foreign("host_user_code", "fk_listings_host_code")
      .references("code")
      .inTable("users")

    table.index(["host_user_code"], "idx_listings_host_code")

    table
      .foreign("contact_user_code", "fk_listings_contact_code")
      .references("code")
      .inTable("users")

    table.index(["contact_user_code"], "idx_listings_contact_code")
  })

  await knex.schema.createTable("listing_images", (table) => {
    table.bigIncrements("id").primary()
    table.bigInteger("listing_id").notNullable()
    table.string("object_key", 500).notNullable()
    table.smallint("sort_order").notNullable().defaultTo(0)
    table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

    table
      .foreign("listing_id", "fk_listing_images_listing")
      .references("id")
      .inTable("listings")
      .onDelete("CASCADE")

    table.index(["listing_id"], "idx_listing_images_listing")
    table.index(["listing_id", "sort_order"], "idx_listing_images_sort")
  })

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_status
    CHECK (status IN ('ACTIVE', 'DISABLED'))
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_payment_type
    CHECK (payment_type IN ('AUTO', 'MANUAL'))
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_capacity
    CHECK (capacity >= 1)
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_check_in_time
    CHECK (check_in_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_check_out_time
    CHECK (check_out_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_minimum_nights
    CHECK (minimum_nights >= 1)
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_maximum_nights
    CHECK (maximum_nights >= 1)
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_nights_range
    CHECK (minimum_nights <= maximum_nights)
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_bedroom_count
    CHECK (bedroom_count >= 0)
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_bathroom_count
    CHECK (bathroom_count >= 0)
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_parking_slot_count
    CHECK (parking_slot_count >= 0)
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_booking_deposit_percent
    CHECK (booking_deposit_percent BETWEEN 0 AND 100)
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_hold_deposit_percent
    CHECK (hold_deposit_percent BETWEEN 0 AND 100)
  `)

  await knex.raw(`
    ALTER TABLE listings
    ADD CONSTRAINT chk_listings_default_commission_percent
    CHECK (default_commission_percent BETWEEN 0 AND 100)
  `)

  await knex.raw(`
    ALTER TABLE listing_images
    ADD CONSTRAINT chk_listing_images_sort_order
    CHECK (sort_order >= 0)
  `)

  await knex.schema.createTable("listing_members", (table) => {
    table.bigIncrements("id").primary()
    table.bigInteger("listing_id").notNullable()
    table.specificType("user_code", "char(5)").notNullable()
    table.text("role").notNullable()
    table.text("status").notNullable().defaultTo("ACTIVE")
    table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

    table
      .foreign("listing_id", "fk_lm_listing")
      .references("id")
      .inTable("listings")

    table
      .foreign("user_code", "fk_lm_user_code")
      .references("code")
      .inTable("users")

    table.unique(["listing_id", "user_code", "role"], {
      indexName: "uq_listing_member",
    })

    table.index(["listing_id", "role"], "idx_lm_listing_role")
  })

  await knex.raw(`
    ALTER TABLE listing_members
    ADD CONSTRAINT chk_lm_role
    CHECK (role IN ('MANAGER', 'AGENT'))
  `)

  await knex.raw(`
    ALTER TABLE listing_members
    ADD CONSTRAINT chk_lm_status
    CHECK (status IN ('ACTIVE', 'DISABLED'))
  `)

  await knex.schema.createTable("manager_permissions", (table) => {
    table.bigIncrements("id").primary()
    table.bigInteger("listing_id").notNullable()
    table.specificType("manager_user_code", "char(5)").notNullable()
    table.boolean("can_manage_calendar").notNullable().defaultTo(false)
    table.boolean("can_override_conflict").notNullable().defaultTo(false)
    table.boolean("can_set_price").notNullable().defaultTo(false)
    table.boolean("can_manage_booking_requests").notNullable().defaultTo(false)
    table.boolean("can_manage_hold_requests").notNullable().defaultTo(false)
    table.boolean("can_manage_agents").notNullable().defaultTo(false)
    table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
    table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

    table
      .foreign("listing_id", "fk_mp_listing")
      .references("id")
      .inTable("listings")

    table
      .foreign("manager_user_code", "fk_mp_mgr_code")
      .references("code")
      .inTable("users")

    table.unique(["listing_id", "manager_user_code"], {
      indexName: "uq_mgr_perm",
    })
  })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists("manager_permissions")
  await knex.schema.dropTableIfExists("listing_members")
  await knex.schema.dropTableIfExists("listing_images")
  await knex.schema.dropTableIfExists("listings")
}