import { z } from "zod"

export const RegisterSchema = z.object({
    email: z.string(),
    phone: z.string(),
    fullName: z.string(),
    gender: z.enum(["MALE", "FEMALE", "OTHER"]).nullable().optional(),
    dob: z.string(),
    password: z.string(),
})

export const RegisterStartSchema = z.object({
    email: z.string(),
    phone: z.string(),
})

export const RegisterVerifySchema = z.object({
    email: z.string(),
    phone: z.string(),
    channel: z.enum(["EMAIL", "PHONE"]),
    code: z.string(),
})

export const ForgotStartSchema = z.object({
    fullName: z.string(),
    email: z.string(),
    phone: z.string(),
})

export const ForgotVerifySchema = z.object({
    resetSessionId: z.string(),
    channel: z.enum(["EMAIL", "PHONE"]),
    code: z.string(),
})

export const ForgotResetSchema = z.object({
    resetSessionId: z.string(),
    newPassword: z.string(),
})

export const LoginSchema = z.object({
    identifier: z.string(),
    password: z.string(),
})
