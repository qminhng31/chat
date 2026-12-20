import { z } from 'zod';

export const verificationCodeSchema = z.string().min(1, 'Nhập mã xác minh').max(64).regex(/^\d+$/, 'Mã xác minh chỉ gồm chữ số');

export function normalizePhone(input: string): string {
  let phone = input.trim().replace(/[\s().-]/g, '');
  if (phone.startsWith('+84')) phone = phone.slice(3);
  else if (phone.startsWith('84')) phone = phone.slice(2);
  if (phone.startsWith('0')) phone = phone.slice(1);
  if (!/^[35789]\d{8}$/.test(phone)) throw new Error('Số điện thoại Việt Nam không hợp lệ');
  return `+84${phone}`;
}
export const emailSchema = z.email('Email không hợp lệ').max(255).transform(v => v.toLowerCase().trim());
export const phoneSchema = z.string().transform((v, ctx) => {
  try { return normalizePhone(v); }
  catch { ctx.addIssue({ code: 'custom', message: 'Số điện thoại Việt Nam không hợp lệ' }); return z.NEVER; }
});
export const passwordSchema = z.string().min(1, 'Mật khẩu không được rỗng');
export const fullNameSchema = z.string().trim().min(2, 'Nhập họ và tên').max(120);
export const userCodeSchema = z.string({ error: 'Mã người dùng phải gồm đúng 4 chữ số' })
  .trim().regex(/^[0-9]{4}$/, 'Mã người dùng phải gồm đúng 4 chữ số');
export const dobSchema = z.string().refine(v => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const date = new Date(v + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === v && date <= new Date();
}, 'Ngày sinh không hợp lệ');
export const profileSchema = z.object({
  fullName: fullNameSchema, dob: dobSchema.nullable().optional(),
  gender: z.enum(['MALE','FEMALE','OTHER']).nullable().optional(),
});
export const contactSchema = z.object({ email: emailSchema, phone: phoneSchema });
