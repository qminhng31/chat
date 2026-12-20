import express, { type ErrorRequestHandler } from 'express';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { randomUUID } from 'node:crypto';
import { db } from './config/db';
import { env } from './config/env';
import { AppError } from './lib/errors';
import { authRoutes } from './modules/auth/auth.routes';
import { adminUserRoutes, userRoutes } from './modules/users/users.routes';
import { conversationRoutes, widgetRoutes } from './modules/conversations/conversations.routes';
import { aiRoutes } from './modules/conversations/ai.routes';
import { adminChatbotRoutes, publicChatbotRoutes, publicTrialRoutes } from './modules/chatbot-settings/settings.routes';
import { mountApiList, type ApiMount } from './docs/api-list';
import { paymentMediaRoutes, paymentWebhookRoutes } from './modules/pms/payments.routes';
import { mediaRoutes } from './modules/conversations/media';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy);
  app.use(pinoHttp({
    genReqId: () => randomUUID(),
    level: process.env.NODE_ENV === 'test' ? 'silent' : 'info',
    redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-hostami-signature"]', 'res.headers["set-cookie"]'],
  }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/webhooks/hostami', paymentWebhookRoutes);
  app.use('/api/admin/chatbot',express.json({limit:'160kb'}));
  app.use(express.json({ limit: '32kb' }));
  app.use(cookieParser());
  app.use('/api', (req, _res, next) => {
    if (!['GET','HEAD','OPTIONS'].includes(req.method)) {
      const origin = req.get('origin');
      const sameOrigin = origin === `${req.protocol}://${req.get('host')}`;
      if (req.get('x-requested-with') !== 'chat' || (origin && !sameOrigin && !env.allowedOrigins.includes(origin))) {
        throw new AppError(403, 'Nguồn yêu cầu không hợp lệ');
      }
    }
    next();
  });
  const health: express.RequestHandler = async (_req, res) => {
    await db.raw('SELECT 1');
    res.json({ status: 'ok', service: 'chat-api', database: 'connected' });
  };
  app.get('/health', health);
  app.get('/api/health', health);
  const apiMounts: ApiMount[] = [
    ['/api/auth', authRoutes],
    ['/api/users', userRoutes],
    ['/api/admin/users', adminUserRoutes],
    ['/api/conversations', conversationRoutes],
    ['/api/widget', widgetRoutes],
    ['/api/media/payments', paymentMediaRoutes],
    ['/api/media', mediaRoutes],
    ['/api/ai', aiRoutes],
    ['/api/admin/chatbot', adminChatbotRoutes],
    ['/api/chatbot', publicChatbotRoutes],
    ['/api/trials/:trialId',publicTrialRoutes],
  ];
  for (const [prefix, router] of apiMounts) app.use(prefix, router);
  if (!env.production) mountApiList(app, apiMounts);
  app.use((_req, res) => res.status(404).json({ message: 'Không tìm thấy API' }));
  const onError: ErrorRequestHandler = (error, req, res, _next) => {
    if (error instanceof AppError) { res.status(error.status).json({ message: error.message, ...(error.errors ? { errors: error.errors } : {}) }); return; }
    if (error.code === '23505') {
      if (error.constraint === 'users_code_unique') {
        const message = 'Mã người dùng đã được sử dụng, vui lòng chọn mã khác';
        res.status(409).json({ message, errors: { code: message } });
      } else res.status(409).json({ message: 'Email hoặc số điện thoại đã được sử dụng' });
      return;
    }
    if (error.type === 'entity.parse.failed') { res.status(400).json({ message: 'Nội dung JSON không hợp lệ' }); return; }
    if (error.type === 'entity.too.large') { res.status(413).json({ message: 'Nội dung yêu cầu quá lớn' }); return; }
    req.log.error({ err: { name: error.name, code: error.code } }, 'Request failed');
    res.status(500).json({ message: 'Không thể xử lý yêu cầu, vui lòng thử lại sau' });
  };
  app.use(onError);
  return app;
}
