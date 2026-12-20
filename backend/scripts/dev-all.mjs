import { spawn } from 'node:child_process';

const children = ['backend', 'admin_system', 'chatbox'].map(workspace =>
  spawn('npm', ['run', workspace === 'backend' ? 'dev' : 'start', '-w', workspace], {
    stdio: 'inherit', env: process.env,
  }));
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
for (const child of children) child.on('exit', code => { if (!stopping) stop(code || 0); });
