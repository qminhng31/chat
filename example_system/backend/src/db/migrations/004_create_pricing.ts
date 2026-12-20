import { Knex } from "knex"

export async function up(knex: Knex): Promise<void> {
    await knex.schema.createTable("listing_default_weekday_prices", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("listing_id").notNullable()
        table.smallint("weekday").notNullable()
        table.bigInteger("price").notNullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.foreign("listing_id", "fk_ldwp_listing").references("id").inTable("listings")

        table.unique(["listing_id", "weekday"], { indexName: "uq_ldwp" })
        table.index(["listing_id"], "idx_ldwp_listing")
    })

    await knex.raw(`
    ALTER TABLE listing_default_weekday_prices
    ADD CONSTRAINT chk_ldwp_weekday
    CHECK (weekday BETWEEN 1 AND 7)
  `)

    await knex.raw(`
    ALTER TABLE listing_default_weekday_prices
    ADD CONSTRAINT chk_ldwp_price
    CHECK (price >= 0)
  `)

    await knex.schema.createTable("listing_season_price_rules", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("listing_id").notNullable()
        table.integer("season_code").notNullable()
        table.string("name", 255).notNullable()
        table.smallint("start_day").notNullable()
        table.smallint("start_month").notNullable()
        table.smallint("end_day").notNullable()
        table.smallint("end_month").notNullable()
        table.text("year_mode").notNullable().defaultTo("FOREVER")
        table.integer("year").nullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.foreign("listing_id", "fk_lspr_listing").references("id").inTable("listings")

        table.unique(["listing_id", "season_code"], {
            indexName: "uq_listing_season_code",
        })
        table.index(["listing_id"], "idx_lspr_listing")
        table.index(["listing_id", "season_code"], "idx_listing_season_code")
    })

    await knex.raw(`
    ALTER TABLE listing_season_price_rules
    ADD CONSTRAINT chk_lspr_start_day
    CHECK (start_day BETWEEN 1 AND 31)
  `)

    await knex.raw(`
    ALTER TABLE listing_season_price_rules
    ADD CONSTRAINT chk_lspr_end_day
    CHECK (end_day BETWEEN 1 AND 31)
  `)

    await knex.raw(`
    ALTER TABLE listing_season_price_rules
    ADD CONSTRAINT chk_lspr_start_month
    CHECK (start_month BETWEEN 1 AND 12)
  `)

    await knex.raw(`
    ALTER TABLE listing_season_price_rules
    ADD CONSTRAINT chk_lspr_end_month
    CHECK (end_month BETWEEN 1 AND 12)
  `)

    await knex.raw(`
    ALTER TABLE listing_season_price_rules
    ADD CONSTRAINT chk_lspr_year_mode
    CHECK (year_mode IN ('ONE_YEAR', 'FOREVER'))
  `)

    await knex.raw(`
    ALTER TABLE listing_season_price_rules
    ADD CONSTRAINT chk_lspr_year
    CHECK (year IS NULL OR year BETWEEN 2000 AND 2100)
  `)

    await knex.schema.createTable("listing_season_weekday_prices", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("season_rule_id").notNullable()
        table.smallint("weekday").notNullable()
        table.bigInteger("price").notNullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table
            .foreign("season_rule_id", "fk_lswp_rule")
            .references("id")
            .inTable("listing_season_price_rules")
            .onDelete("CASCADE")

        table.unique(["season_rule_id", "weekday"], {
            indexName: "uq_lswp",
        })
        table.index(["season_rule_id"], "idx_lswp_rule")
    })

    await knex.raw(`
    ALTER TABLE listing_season_weekday_prices
    ADD CONSTRAINT chk_lswp_weekday
    CHECK (weekday BETWEEN 1 AND 7)
  `)

    await knex.raw(`
    ALTER TABLE listing_season_weekday_prices
    ADD CONSTRAINT chk_lswp_price
    CHECK (price >= 0)
  `)

    await knex.schema.createTable("listing_day_price_overrides", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("listing_id").notNullable()
        table.date("day").notNullable()
        table.bigInteger("price").notNullable()
        table.string("reason", 255).nullable()
        table.bigInteger("created_by_user_id").nullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.foreign("listing_id", "fk_ldpo_listing").references("id").inTable("listings")
        table.foreign("created_by_user_id", "fk_ldpo_creator").references("id").inTable("users")

        table.unique(["listing_id", "day"], { indexName: "uq_ldpo" })
        table.index(["listing_id", "day"], "idx_ldpo_listing_day")
    })

    await knex.raw(`
    ALTER TABLE listing_day_price_overrides
    ADD CONSTRAINT chk_ldpo_price
    CHECK (price >= 0)
  `)
}

export async function down(knex: Knex): Promise<void> {
    await knex.schema.dropTableIfExists("listing_day_price_overrides")
    await knex.schema.dropTableIfExists("listing_season_weekday_prices")
    await knex.schema.dropTableIfExists("listing_season_price_rules")
    await knex.schema.dropTableIfExists("listing_default_weekday_prices")
}