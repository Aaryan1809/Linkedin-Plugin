#!/usr/bin/env node
// A fake `claude` CLI used by the tests. It behaves like `claude -p --output-format json`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
if (process.env.MOCK_ARGS_FILE) fs.appendFileSync(process.env.MOCK_ARGS_FILE, `${JSON.stringify(args)}\n`);

if (args.includes('--version')) {
  process.stdout.write('9.9.9 (Claude Code)\n');
  process.exit(0);
}
if (process.env.MOCK_REJECT_TOOLS === '1' && args.includes('--tools')) {
  process.stderr.write("error: unknown option '--tools'\n");
  process.exit(1);
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  if (process.env.MOCK_INPUT_FILE && !input.includes('## Problems found')) fs.writeFileSync(process.env.MOCK_INPUT_FILE, input);
  const out = (obj, code = 0) => {
    process.stdout.write(`${JSON.stringify(obj)}\n`);
    process.exit(code);
  };
  if (process.env.MOCK_MODE === 'login') {
    out({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }, 1);
  }
  if (process.env.MOCK_MODE === 'slow') {
    setTimeout(() => out({ type: 'result', subtype: 'success', is_error: false, result: 'late' }), 60000);
    return;
  }
  if (input.includes('Reply with exactly: HELPER OK')) {
    out({ type: 'result', subtype: 'success', is_error: false, result: 'HELPER OK', duration_ms: 5 });
  }
  const isRepair = input.includes('## Problems found in your previous answer');
  const file = isRepair
    ? path.join(here, 'mock-answer-good.json')
    : process.env.MOCK_ANSWER_FILE || path.join(here, 'mock-answer-good.json');
  const answer = fs.readFileSync(file, 'utf8');
  out({ type: 'result', subtype: 'success', is_error: false, result: answer, duration_ms: 1234 });
});
