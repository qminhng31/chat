import { z } from 'zod';

export class AppError extends Error {
  constructor(public status: number, message: string, public errors?: Record<string, string>) { super(message); }
}
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const field = String(issue.path[0] || 'form');
    errors[field] ||= issue.message;
  }
  throw new AppError(400, 'Vui lòng kiểm tra thông tin đã nhập', errors);
}
