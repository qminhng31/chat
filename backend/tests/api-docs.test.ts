import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import express, { Router, type Express } from 'express';
import request from 'supertest';
import { mountApiList, mountNestedApi } from '../src/docs/api-list';

let app: Express;
let config: typeof import('../src/config/env');
before(async () => {
  process.env.NODE_ENV = 'test';
  config = await import('../src/config/env');
  app = (await import('../src/app')).createApp();
});
after(async () => { await (await import('../src/config/db')).db.destroy(); });

test('the API page only lists methods and paths from all mounted routers', async () => {
  const page = await request(app).get('/api-docs/').expect(200).expect('Content-Type', /html/).expect('Cache-Control', 'no-store');
  for (const [method, path] of [
    ['GET', '/health'], ['GET', '/api/health'], ['POST', '/api/auth/login'], ['PUT', '/api/users/me'],
    ['PATCH', '/api/admin/users/:id/status'], ['POST', '/api/conversations/:id/claim'],
    ['GET', '/api/conversations/events'], ['POST', '/api/widget/messages'], ['POST', '/api/ai/respond'],
    ['GET', '/api/conversations/:id/status-history'],
    ['PUT', '/api/admin/chatbot/settings'], ['GET', '/api/chatbot/settings'],
    ['GET', '/api/admin/chatbot/documents'], ['POST', '/api/admin/chatbot/trials'],
    ['PUT', '/api/admin/chatbot/trials/:trialId/settings'], ['POST', '/api/admin/chatbot/trials/:trialId/apply'],
    ['GET', '/api/trials/:trialId/settings'], ['POST', '/api/trials/:trialId/widget/sessions'],
    ['GET', '/api/trials/:trialId/widget/events'],
  ]) assert.ok(page.text.includes(`<tr><td>${method}</td><td>${path}</td></tr>`), `${method} ${path}`);
  assert.doesNotMatch(page.text, /<script|<button|<input|<form|Swagger|Authorize|Try it out|Đăng nhập/);
  await request(app).get('/api/openapi.json').expect(404);
  await request(app).get('/api-docs/swagger-ui-init.js').expect(404);
});

test('each view includes newly registered routes, deduplicates entries and escapes HTML', async () => {
  const live = express();
  const router = Router();
  const handler = (_req: express.Request, res: express.Response) => { res.sendStatus(204); };
  router.get('/', handler);
  live.use('/api/check', router);
  mountApiList(live, [['/api/check', router]]);
  const first = await request(live).get('/api-docs').expect(200);
  assert.ok(first.text.includes('<tr><td>GET</td><td>/api/check</td></tr>'));
  assert.ok(!first.text.includes('/api/check/new'));

  router.post('/new', handler);
  router.post('/new', handler);
  router.get('/<item>', handler);
  const nested = Router();
  nested.post('/messages', handler);
  mountNestedApi(router, '/widget', nested);
  live.delete('/api/direct/:id', handler);
  const next = await request(live).get('/api-docs').expect(200);
  assert.equal(next.text.split('<tr><td>POST</td><td>/api/check/new</td></tr>').length - 1, 1);
  assert.ok(next.text.includes('<tr><td>DELETE</td><td>/api/direct/:id</td></tr>'));
  assert.ok(next.text.includes('/api/check/&lt;item&gt;'));
  assert.ok(next.text.includes('<tr><td>POST</td><td>/api/check/widget/messages</td></tr>'));
  assert.ok(!next.text.includes('<td>/api-docs</td>'));
});

test('the API list is not mounted in production', async () => {
  const previous = config.env.production;
  try {
    config.env.production = true;
    const productionApp = (await import('../src/app')).createApp();
    await request(productionApp).get('/api-docs/').expect(404);
  } finally { config.env.production = previous; }
});
