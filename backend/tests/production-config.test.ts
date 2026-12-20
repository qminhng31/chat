import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

function productionConfig(settings: Record<string, string> = {}) {
  return spawnSync(process.execPath, ['--import', 'tsx', '-e', `
    const {env} = require('./src/config/env');
    const app = require('./src/app').createApp();
    const request = Object.create(app.request);
    request.app = app;
    request.socket = {remoteAddress:'203.0.113.99'};
    request.headers = {'x-forwarded-for':'203.0.113.10'};
    console.log(JSON.stringify({production:env.production,devOtp:env.devOtp,allowSignup:env.allowSignup,
      allowedOrigins:env.allowedOrigins,trustProxy:env.trustProxy,untrustedClientIp:request.ip}));
    require('./src/config/db').db.destroy();
  `], {
    cwd: path.resolve(__dirname, '..'), encoding: 'utf8',
    env: {...process.env, NODE_ENV:'production', DEV_OTP:'true', ALLOW_SIGNUP:'true',
      TRUST_PROXY:'loopback', PMS_WRITES_ENABLED:'false', ALLOWED_ORIGINS:' https://admin.example.com, https://chat.example.com ', ...settings},
  });
}

test('production starts with legacy DEV_OTP enabled, hides codes and normalizes public origins', () => {
  const result = productionConfig();
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(result.stdout.trim());
  assert.equal(config.production, true); assert.equal(config.devOtp, false); assert.equal(config.allowSignup, false);
  assert.deepEqual(config.allowedOrigins, ['https://admin.example.com', 'https://chat.example.com']);
  assert.deepEqual(config.trustProxy, ['loopback']);
  assert.equal(config.untrustedClientIp, '203.0.113.99');
});

test('production payment writes require the callback signing secret', () => {
  const result = productionConfig({PMS_WRITES_ENABLED:'true',PMS_LISTING_URL:'https://pms.example/api/external/v1/listings/123',
    PMS_API_KEY:'test-key',HOSTAMI_CALLBACK_SECRET:''});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /HOSTAMI_CALLBACK_SECRET/);
});

test('configured production payments start and blanket proxy trust is rejected', () => {
  const configured = productionConfig({PMS_WRITES_ENABLED:'true',PMS_LISTING_URL:'https://pms.example/api/external/v1/listings/123',
    PMS_API_KEY:'test-key',HOSTAMI_CALLBACK_SECRET:'callback-secret-fixture'});
  assert.equal(configured.status, 0, configured.stderr);
  for (const value of ['true', '1']) {
    const rejected = productionConfig({TRUST_PROXY:value});
    assert.notEqual(rejected.status, 0); assert.match(rejected.stderr, /TRUST_PROXY/);
  }
});
