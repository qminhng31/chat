import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../lib/auth';
import { parse } from '../../lib/errors';
import { rateLimit } from '../../lib/rate-limit';
import { aiRespond } from './ai.service';

export const aiRoutes = Router();
aiRoutes.use(requireAuth);
aiRoutes.post('/respond', rateLimit('ai-respond', 60, 1), async (req, res) => {
  const input = parse(z.object({
    message: z.string().trim().min(1).max(4000),
    history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(4000) })).max(30).default([]),
  }), req.body);
  res.json(await aiRespond(input.message, input.history));
});
