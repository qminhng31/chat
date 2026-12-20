export async function sendEmailOtp(email: string, otp: string) {
  console.log(`[OTP EMAIL] ${email} => ${otp}`);
}

// import nodemailer from "nodemailer";

// const {
//     SMTP_HOST,
//     SMTP_PORT,
//     SMTP_USER,
//     SMTP_PASS,
//     SMTP_SECURE,
//     SMTP_FROM,
// } = process.env;

// export const mailer = nodemailer.createTransport({
//     host: SMTP_HOST,
//     port: Number(SMTP_PORT || 587),
//     secure: (SMTP_SECURE || "false") === "true",
//     auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
// });

// export async function sendEmailOtp(to: string, code: string) {
//     if (!SMTP_HOST || !SMTP_FROM) {
//         throw new Error("Missing SMTP config (SMTP_HOST/SMTP_FROM)");
//     }

//     const subject = "Mã OTP xác minh email";
//     const text =
//         `Mã OTP của bạn là: ${code}
// Mã có hiệu lực trong 5 phút.
// Nếu bạn không yêu cầu, hãy bỏ qua email này.`;

//     await mailer.sendMail({
//         from: SMTP_FROM,
//         to,
//         subject,
//         text,
//     });
// }