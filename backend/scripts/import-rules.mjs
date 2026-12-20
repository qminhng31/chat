import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./import-rules.py', import.meta.url));
const candidates = [...new Set([process.env.RULES_PYTHON, '/usr/bin/python3', 'python3', 'python'].filter(Boolean))];
for (const python of candidates) {
  const check = spawnSync(python, ['-c', 'import xml.etree.ElementTree as E; E.fromstring("<ok/>")'], { stdio: 'ignore' });
  if (check.status !== 0) continue;
  const result = spawnSync(python, [script, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(result.status ?? 1);
}
console.error('Cần Python 3 với thư viện XML chuẩn để nhập rules.xlsx. Có thể cấu hình RULES_PYTHON.');
process.exit(1);
