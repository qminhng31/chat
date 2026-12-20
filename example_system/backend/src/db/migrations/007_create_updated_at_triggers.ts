import { Knex } from "knex"

const tables = [
    "users",
    "signup_verifications",
    "password_reset_sessions",
    "listings",
    "manager_permissions",
    "agent_requests",
    "bookings",
    "holds",
    "blocks",
    "inventory_nights",
    "listing_default_weekday_prices",
    "listing_season_price_rules",
    "listing_season_weekday_prices",
    "listing_day_price_overrides",
    "ota_channels",
    "external_bookings",
    "incidents",
]

export async function up(knex: Knex): Promise<void> {
    await knex.raw(`
    CREATE OR REPLACE FUNCTION set_updated_at()
    RETURNS TRIGGER AS $$
    BEGIN
      NEW.updated_at = CURRENT_TIMESTAMP;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `)

    for (const tableName of tables) {
        await knex.raw(`
      DROP TRIGGER IF EXISTS trg_${tableName}_updated_at ON ${tableName}
    `)

        await knex.raw(`
      CREATE TRIGGER trg_${tableName}_updated_at
      BEFORE UPDATE ON ${tableName}
      FOR EACH ROW
      EXECUTE FUNCTION set_updated_at()
    `)
    }
}

export async function down(knex: Knex): Promise<void> {
    for (const tableName of tables) {
        await knex.raw(`
      DROP TRIGGER IF EXISTS trg_${tableName}_updated_at ON ${tableName}
    `)
    }

    await knex.raw(`
    DROP FUNCTION IF EXISTS set_updated_at()
  `)
}