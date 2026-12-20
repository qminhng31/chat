import { Router, raw } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '../../config/db';
import { publicUser, requireAdmin, requireAuth, type UserRow } from '../../lib/auth';
import { AppError, parse } from '../../lib/errors';
import { hashPassword } from '../../lib/password';
import { contactSchema, passwordSchema, profileSchema, userCodeSchema, verificationCodeSchema } from '../../lib/validation';
import { audit } from '../../lib/audit';
import { rateLimit } from '../../lib/rate-limit';
import { startVerification, verifiedChallenge, verifyChannel } from '../auth/verification.service';

export const userRoutes = Router();
userRoutes.use(requireAuth);
userRoutes.get('/me', (req, res) => res.json({ user: publicUser(req.user!) }));
userRoutes.get('/me/avatar', async (req,res)=>{
  const avatar=await db('user_avatars').where({user_id:req.user!.id}).first();
  if(!avatar)throw new AppError(404,'Chưa có ảnh đại diện');
  res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
  res.type(avatar.mime).send(avatar.data);
});
userRoutes.put('/me/avatar',rateLimit('avatar-update',20,60),raw({type:()=>true,limit:'2mb'}),async(req,res)=>{
  const data=req.body;
  if(!Buffer.isBuffer(data)||!data.length)throw new AppError(400,'Vui lòng chọn ảnh hợp lệ');
  const mime=data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png'
    : data[0]===255 && data[1]===216 && data[2]===255 ? 'image/jpeg'
    : data.subarray(0,4).toString()==='RIFF' && data.subarray(8,12).toString()==='WEBP' ? 'image/webp' : null;
  if(!mime)throw new AppError(400,'Ảnh phải có định dạng PNG, JPG hoặc WEBP');
  const user=await db.transaction(async trx=>{
    await trx('users').where({id:req.user!.id}).forUpdate().first();
    await trx('user_avatars').insert({user_id:req.user!.id,data,mime,updated_at:new Date()}).onConflict('user_id').merge();
    const rows=await trx<UserRow>('users').where({id:req.user!.id}).update({avatar_version:randomUUID(),updated_at:new Date()}).returning('*');
    await audit(req.user!.id,'AVATAR_UPDATED',req.user!.id,{mime,bytes:data.length},trx);
    return rows[0]!;
  });
  res.json({user:publicUser(user),message:'Đã cập nhật ảnh đại diện.'});
});
userRoutes.put('/me', async (req, res) => {
  const data = parse(profileSchema, req.body);
  const user = await db.transaction(async trx => {
    const rows = await trx<UserRow>('users').where({ id: req.user!.id }).update({
      full_name: data.fullName, dob: data.dob || null, gender: data.gender || null, updated_at: new Date(),
    }).returning('*');
    await audit(req.user!.id, 'PROFILE_UPDATED', req.user!.id, {}, trx);
    return rows[0]!;
  });
  res.json({ user: publicUser(user), message: 'Đã cập nhật thông tin cá nhân.' });
});
userRoutes.post('/me/contact/start', rateLimit('contact-start', 10, 60), async (req, res) => {
  const { email, phone } = parse(contactSchema, req.body);
  if (email === req.user!.email && phone === req.user!.phone) throw new AppError(400, 'Email và số điện thoại chưa thay đổi');
  const exists = await db('users').whereNot({ id: req.user!.id }).where(q => q.where({ email }).orWhere({ phone })).first();
  if (exists) throw new AppError(409, 'Email hoặc số điện thoại đã được sử dụng');
  res.json(await startVerification('CONTACT', email, phone, req.user!.id, {
    email:email===req.user!.email,phone:phone===req.user!.phone,baseEmail:req.user!.email,basePhone:req.user!.phone,
  }));
});
userRoutes.post('/me/contact/verify', rateLimit('contact-verify', 40, 15), async (req, res) => {
  const data = parse(z.object({ verificationId: z.uuid(), channel: z.enum(['EMAIL','PHONE']), code: verificationCodeSchema }), req.body);
  res.json(await verifyChannel(data.verificationId, 'CONTACT', data.channel, data.code, req.user!.id));
});
userRoutes.put('/me/contact', async (req, res) => {
  const data = parse(profileSchema.partial().extend({verificationId:z.uuid()}),req.body);
  const {verificationId}=data;
  const user = await db.transaction(async trx => {
    const current=await trx<UserRow>('users').where({ id: req.user!.id }).forUpdate().first();
    const challenge = await verifiedChallenge(trx, verificationId, 'CONTACT', req.user!.id);
    if(!current || (challenge.base_email && challenge.base_email!==current.email) || (challenge.base_phone && challenge.base_phone!==current.phone)) throw new AppError(409,'Thông tin liên hệ đã thay đổi, vui lòng xác minh lại');
    const rows = await trx<UserRow>('users').where({ id: req.user!.id }).update({ email: challenge.email, phone: challenge.phone, updated_at: new Date(),
      ...(data.fullName!==undefined?{full_name:data.fullName}:{}),...(data.dob!==undefined?{dob:data.dob}:{}),...(data.gender!==undefined?{gender:data.gender}:{}) }).returning('*');
    await trx('account_verifications').where({ id: challenge.id }).update({ used_at: new Date() });
    await audit(req.user!.id, 'CONTACT_UPDATED', req.user!.id, {}, trx);
    return rows[0]!;
  });
  res.json({ user: publicUser(user), message: 'Đã cập nhật thông tin cá nhân.' });
});

export const adminUserRoutes = Router();
adminUserRoutes.use(requireAuth, requireAdmin);
adminUserRoutes.get('/', async (req, res) => {
  const { q, page, pageSize } = parse(z.object({ q: z.string().trim().max(100).default(''), page: z.coerce.number().int().min(1).max(10000).default(1), pageSize: z.coerce.number().refine(value => [5,10,20,50,100].includes(value)).default(20) }), req.query);
  const base = db<UserRow>('users');
  if (q) base.where(builder => {
    const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    builder.whereILike('full_name', pattern).orWhereILike('email', pattern).orWhereILike('phone', pattern).orWhereILike('code', pattern);
  });
  const count = await base.clone().count<{ count: string }[]>('* as count');
  const rows = await base.clone().select('*').orderBy('id').limit(pageSize).offset((page - 1) * pageSize);
  res.json({ users: rows.map(publicUser), total: Number(count[0]?.count || 0), page, pageSize });
});
adminUserRoutes.post('/', rateLimit('admin-create-user', 20, 60), async (req, res) => {
  const data = parse(profileSchema.merge(contactSchema).extend({ code: userCodeSchema, password: passwordSchema }), req.body);
  const hash = await hashPassword(data.password);
  const user = await db.transaction(async trx => {
    const rows = await trx<UserRow>('users').insert({ code: data.code, email: data.email, phone: data.phone,
      full_name: data.fullName, dob: data.dob || null, gender: data.gender || null,
      role: 'AGENT', status: 'ACTIVE', password_hash: hash }).returning('*');
    await audit(req.user!.id, 'AGENT_CREATED', rows[0]!.id, {}, trx);
    return rows[0]!;
  });
  res.status(201).json({ user: publicUser(user), message: 'Đã tạo tài khoản CSKH.' });
});
adminUserRoutes.patch('/:id/status', async (req, res) => {
  const id = parse(z.coerce.number().int().positive(), req.params.id);
  const { status } = parse(z.object({ status: z.enum(['ACTIVE','DISABLED']) }), req.body);
  const user = await db.transaction(async trx => {
    const target = await trx<UserRow>('users').where({ id }).forUpdate().first();
    if (!target) throw new AppError(404, 'Không tìm thấy tài khoản');
    if (target.role === 'ADMIN') throw new AppError(403, 'Tài khoản Admin không được thay đổi qua quản lý CSKH');
    const rows = await trx<UserRow>('users').where({ id }).update({ status, updated_at: new Date() }).returning('*');
    if (status === 'DISABLED') {
      await trx('auth_sessions').where({ user_id: id }).whereNull('revoked_at').update({ revoked_at: new Date() });
      await trx('account_verifications').where({ user_id: id }).whereNull('used_at').update({ used_at: new Date() });
    }
    await audit(req.user!.id, status === 'ACTIVE' ? 'AGENT_ENABLED' : 'AGENT_DISABLED', id, {}, trx);
    return rows[0]!;
  });
  res.json({ user: publicUser(user), message: status === 'ACTIVE' ? 'Đã mở khóa tài khoản.' : 'Đã khóa tài khoản và thu hồi phiên đăng nhập.' });
});
