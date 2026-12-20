import { Knex } from "knex"

export async function up(knex: Knex): Promise<void> {
    await knex.schema.createTable("users", (table) => {
        table.bigIncrements("id").primary()
        table.specificType("code", "char(5)").notNullable().unique()
        table.string("email", 255).notNullable().unique()
        table.string("phone", 32).notNullable().unique()
        table.string("full_name", 255).notNullable()
        table.date("dob").notNullable()
        table.text("gender").notNullable()
        table.string("avatar_object_key", 500).nullable()
        table.string("password_hash", 255).notNullable()
        table.text("role").notNullable().defaultTo("USER")
        table.text("status").notNullable().defaultTo("ACTIVE")
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
    })

    await knex.raw(`
    ALTER TABLE users
    ADD CONSTRAINT chk_users_role
    CHECK (role IN ('ADMIN', 'USER'))
  `)

    await knex.raw(`
    ALTER TABLE users
    ADD CONSTRAINT chk_users_status
    CHECK (status IN ('ACTIVE', 'DISABLED'))
  `)

    await knex.raw(`
    ALTER TABLE users
    ADD CONSTRAINT chk_users_gender
    CHECK (gender IN ('MALE', 'FEMALE', 'OTHER') OR gender IS NULL)
  `)

    await knex.schema.createTable("signup_verifications", (table) => {
        table.bigIncrements("id").primary()
        table.string("email", 255).notNullable()
        table.string("phone", 32).notNullable()
        table.string("email_code_hash", 255).nullable()
        table.string("phone_code_hash", 255).nullable()
        table.boolean("email_verified").notNullable().defaultTo(false)
        table.boolean("phone_verified").notNullable().defaultTo(false)
        table.timestamp("email_expires_at", { useTz: false }).nullable()
        table.timestamp("phone_expires_at", { useTz: false }).nullable()
        table.integer("email_attempts").notNullable().defaultTo(0)
        table.integer("phone_attempts").notNullable().defaultTo(0)
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table.unique(["email", "phone"], {
            indexName: "uq_signup_email_phone",
        })
        table.index(["email"], "idx_signup_email")
        table.index(["phone"], "idx_signup_phone")
    })

    await knex.schema.createTable("password_reset_sessions", (table) => {
        table.bigIncrements("id").primary()
        table.string("reset_session_id", 64).notNullable().unique()
        table.bigInteger("user_id").notNullable()
        table.string("email", 255).notNullable()
        table.string("phone", 30).notNullable()
        table.string("email_code_hash", 255).notNullable()
        table.string("phone_code_hash", 255).notNullable()
        table.boolean("email_verified").notNullable().defaultTo(false)
        table.boolean("phone_verified").notNullable().defaultTo(false)
        table.timestamp("expires_at", { useTz: false }).notNullable()
        table.timestamp("used_at", { useTz: false }).nullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table
            .foreign("user_id", "fk_prs_user")
            .references("id")
            .inTable("users")

        table.index(["user_id"], "idx_prs_user_id")
        table.index(["expires_at"], "idx_prs_expires")
    })

    await knex.schema.createTable("auth_sessions", (table) => {
        table.bigIncrements("id").primary()
        table.bigInteger("user_id").notNullable()
        table.string("refresh_token_hash", 255).notNullable()
        table.boolean("is_revoked").notNullable().defaultTo(false)
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("last_used_at", { useTz: false }).nullable()
        table.timestamp("expires_at", { useTz: false }).notNullable()
        table.string("ip", 64).nullable()
        table.string("user_agent", 500).nullable()
        table.string("device_name", 120).nullable()
        table.timestamp("revoked_at", { useTz: false }).nullable()

        table
            .foreign("user_id", "fk_session_user")
            .references("id")
            .inTable("users")

        table.index(["user_id"], "idx_session_user")
        table.index(["expires_at", "is_revoked"], "idx_session_exp")
        table.index(["user_id", "is_revoked"], "idx_session_active")
    })

    await knex.schema.createTable("profile_update_verifications", (table) => {
        table.bigIncrements("id").primary()
        table.string("verification_session_id", 64).notNullable().unique()
        table.bigInteger("user_id").notNullable()
        table.string("next_email", 255).nullable()
        table.string("next_phone", 32).nullable()
        table.string("email_code_hash", 255).nullable()
        table.string("phone_code_hash", 255).nullable()
        table.boolean("email_verified").notNullable().defaultTo(false)
        table.boolean("phone_verified").notNullable().defaultTo(false)
        table.timestamp("email_expires_at", { useTz: false }).nullable()
        table.timestamp("phone_expires_at", { useTz: false }).nullable()
        table.integer("email_attempts").notNullable().defaultTo(0)
        table.integer("phone_attempts").notNullable().defaultTo(0)
        table.timestamp("completed_at", { useTz: false }).nullable()
        table.timestamp("created_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())
        table.timestamp("updated_at", { useTz: false }).notNullable().defaultTo(knex.fn.now())

        table
            .foreign("user_id", "fk_puv_user")
            .references("id")
            .inTable("users")

        table.index(["user_id"], "idx_puv_user_id")
        table.index(["completed_at"], "idx_puv_completed_at")
    })
}

export async function down(knex: Knex): Promise<void> {
    await knex.schema.dropTableIfExists("profile_update_verifications")
    await knex.schema.dropTableIfExists("auth_sessions")
    await knex.schema.dropTableIfExists("password_reset_sessions")
    await knex.schema.dropTableIfExists("signup_verifications")
    await knex.schema.dropTableIfExists("users")
}
