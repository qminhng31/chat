import { Knex } from "knex"

export async function up(knex: Knex): Promise<void> {
    await knex("users")
        .insert([
            {
                code: "00000",
                email: "admin@test.com",
                phone: "+84900000001",
                full_name: "Nguyen Admin",
                dob: "2000-01-01",
                gender: "MALE",
                avatar_object_key: "users/avatars/default.jpg",
                password_hash: "$2b$12$LxrjHud71rV9owAccPAuL.QDXoODlnJGCo7bOoKiLyzwR/hZpINSW",
                role: "ADMIN",
                status: "ACTIVE",
            },
            {
                code: "00001",
                email: "user1@test.com",
                phone: "+84900000002",
                full_name: "Tran Chu Nha",
                dob: "2000-01-01",
                gender: "MALE",
                avatar_object_key: "users/avatars/default.jpg",
                password_hash: "$2b$12$LxrjHud71rV9owAccPAuL.QDXoODlnJGCo7bOoKiLyzwR/hZpINSW",
                role: "USER",
                status: "ACTIVE",
            },
            {
                code: "00002",
                email: "user2@test.com",
                phone: "+84900000003",
                full_name: "Pham Quan Ly",
                dob: "2000-01-01",
                gender: "MALE",
                avatar_object_key: "users/avatars/default.jpg",
                password_hash: "$2b$12$LxrjHud71rV9owAccPAuL.QDXoODlnJGCo7bOoKiLyzwR/hZpINSW",
                role: "USER",
                status: "ACTIVE",
            },
            {
                code: "00003",
                email: "user3@test.com",
                phone: "+84900000004",
                full_name: "Le Moi Gioi",
                dob: "2000-01-01",
                gender: "MALE",
                avatar_object_key: "users/avatars/default.jpg",
                password_hash: "$2b$12$LxrjHud71rV9owAccPAuL.QDXoODlnJGCo7bOoKiLyzwR/hZpINSW",
                role: "USER",
                status: "ACTIVE",
            },
        ])
        .onConflict("code")
        .ignore()
}

export async function down(knex: Knex): Promise<void> {
    await knex("users")
        .whereIn("code", ["00000", "00001", "00002", "00003"])
        .del()
}