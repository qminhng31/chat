import { createApp } from './app';
import { env } from './config/env';
import { db } from './config/db';
import { closeChatStreams } from './modules/conversations/events';
import { startAiWorker } from './modules/conversations/ai-worker';
import { startTrialExpiryWorker } from './modules/chatbot-settings/trials.service';
import { startPaymentWorker } from './modules/pms/payment-worker';

async function main() {
  console.log(`Đang kết nối PostgreSQL: ${env.dbHost}:${env.dbPort}/${env.dbName}`);
  await db.raw('SELECT 1');
  const stopAiWorker = startAiWorker();
  const stopTrialWorker=startTrialExpiryWorker();
  const stopPaymentWorker=startPaymentWorker();
  const server = createApp().listen(env.port, env.host, () => {
    console.log(`Chat API: http://${env.host}:${env.port}`);
    console.log(`AI: openai / ${env.aiModel}`);
  });
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    closeChatStreams();
    server.close(async () => { await stopAiWorker();await stopTrialWorker();await stopPaymentWorker(); await db.destroy(); process.exit(0); });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
}
main().catch(async error => {
  console.error('Không khởi động được API. Kiểm tra PostgreSQL và backend/.env.');
  const causes = error instanceof AggregateError ? error.errors : [error];
  for (const cause of causes) console.error(cause instanceof Error ? cause.message : String(cause));
  await db.destroy();
  process.exitCode = 1;
});
