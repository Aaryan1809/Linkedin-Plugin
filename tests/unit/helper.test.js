import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMessageReader, encodeMessage } from '../../helper/lib/native-messaging.js';
import { buildSpawn, findClaude, parseClaudeJson, runClaude, SAFE_ARGS, classifyFailure } from '../../helper/lib/claude.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MOCK = path.join(ROOT, 'tests/fixtures/mock-claude.mjs');
const HOST = path.join(ROOT, 'helper/host.js');

test('native messaging framing round-trips, including split chunks and unicode', () => {
  const got = [];
  const feed = createMessageReader((m) => got.push(m));
  const a = encodeMessage({ id: 1, text: 'héllo — नमस्ते' });
  const b = encodeMessage({ id: 2 });
  const all = Buffer.concat([a, b]);
  feed(all.subarray(0, 3));
  feed(all.subarray(3, 20));
  feed(all.subarray(20));
  assert.deepEqual(got, [{ id: 1, text: 'héllo — नमस्ते' }, { id: 2 }]);
});

test('buildSpawn quotes .cmd files on Windows and keeps the empty --tools value', () => {
  const spec = buildSpawn('C:\\Users\\Aaryan Soni\\AppData\\Roaming\\npm\\claude.cmd', SAFE_ARGS, 'win32');
  assert.equal(spec.options.shell, true);
  assert.equal(spec.command, '"C:\\Users\\Aaryan Soni\\AppData\\Roaming\\npm\\claude.cmd"');
  assert.equal(spec.args[spec.args.indexOf('--tools') + 1], '""');
  const exe = buildSpawn('C:\\Users\\a\\.local\\bin\\claude.exe', SAFE_ARGS, 'win32');
  assert.equal(exe.options.shell, false);
  assert.equal(exe.args[exe.args.indexOf('--tools') + 1], '');
});

test('findClaude prefers config, then CLAUDE_PATH', () => {
  assert.equal(findClaude({ config: { claudePath: MOCK }, env: {} }), MOCK);
  assert.equal(findClaude({ config: {}, env: { CLAUDE_PATH: MOCK } }), MOCK);
  assert.equal(findClaude({ config: { claudePath: '/nope/claude' }, env: { PATH: '' } }), null);
});

test('parseClaudeJson tolerates warnings before the JSON line', () => {
  assert.deepEqual(parseClaudeJson('warning: something\n{"result":"x"}\n'), { result: 'x' });
  assert.equal(parseClaudeJson(''), null);
});

test('classifyFailure recognises login and limit errors', () => {
  assert.equal(classifyFailure('Not logged in · Please run /login'), 'not_logged_in');
  assert.equal(classifyFailure('Claude usage limit reached, resets at 5pm'), 'usage_limit');
  assert.equal(classifyFailure('boom'), 'claude_error');
});

test('runClaude sends the prompt on stdin with all tools disabled', async () => {
  const argsFile = path.join(os.tmpdir(), `mock-args-${process.pid}.txt`);
  fs.rmSync(argsFile, { force: true });
  const res = await runClaude({
    claudePath: MOCK,
    prompt: 'Reply with exactly: HELPER OK',
    model: 'sonnet',
    cwd: os.tmpdir(),
    env: { ...process.env, MOCK_ARGS_FILE: argsFile },
  });
  assert.equal(res.text, 'HELPER OK');
  const args = JSON.parse(fs.readFileSync(argsFile, 'utf8').trim().split('\n')[0]);
  assert.deepEqual(args.slice(0, SAFE_ARGS.length), SAFE_ARGS);
  assert.deepEqual(args.slice(-2), ['--model', 'sonnet']);
});

test('runClaude falls back to legacy flags for old Claude Code versions', async () => {
  const res = await runClaude({
    claudePath: MOCK,
    prompt: 'Reply with exactly: HELPER OK',
    cwd: os.tmpdir(),
    env: { ...process.env, MOCK_REJECT_TOOLS: '1' },
  });
  assert.equal(res.usedLegacyArgs, true);
  assert.equal(res.text, 'HELPER OK');
});

test('runClaude reports "not logged in" clearly', async () => {
  await assert.rejects(
    runClaude({ claudePath: MOCK, prompt: 'x', cwd: os.tmpdir(), env: { ...process.env, MOCK_MODE: 'login' } }),
    (err) => err.code === 'not_logged_in',
  );
});

test('runClaude times out and kills the process', async () => {
  await assert.rejects(
    runClaude({ claudePath: MOCK, prompt: 'x', cwd: os.tmpdir(), timeoutMs: 1500, env: { ...process.env, MOCK_MODE: 'slow' } }),
    (err) => err.code === 'timeout',
  );
});

test('runClaude rejects odd model names', async () => {
  await assert.rejects(runClaude({ claudePath: MOCK, prompt: 'x', model: 'sonnet; rm -rf /' }), (err) => err.code === 'bad_request');
});

function talkToHost(messages, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HOST, 'chrome-extension://ckchcmpbhicajknjemnkiifjplggkpmo/'], {
      env: { ...process.env, CLAUDE_PATH: MOCK, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const replies = [];
    const feed = createMessageReader((m) => {
      replies.push(m);
      if (replies.length === messages.length) child.stdin.end();
    });
    child.stdout.on('data', feed);
    child.on('error', reject);
    child.on('close', () => resolve(replies));
    for (const m of messages) child.stdin.write(encodeMessage(m));
  });
}

test('host answers ping and claude requests over native messaging', async () => {
  const replies = await talkToHost([
    { id: 'a', type: 'ping' },
    { id: 'b', type: 'claude', prompt: 'Reply with exactly: HELPER OK', model: 'sonnet' },
    { id: 'c', type: 'nope' },
    { id: 'd', type: 'claude', prompt: '' },
  ]);
  const byId = Object.fromEntries(replies.map((r) => [r.id, r]));
  assert.equal(byId.a.ok, true);
  assert.equal(byId.a.claudeVersion, '9.9.9 (Claude Code)');
  assert.equal(byId.b.ok, true);
  assert.equal(byId.b.text, 'HELPER OK');
  assert.equal(byId.c.ok, false);
  assert.equal(byId.d.ok, false);
  assert.equal(byId.d.error, 'bad_request');
});

test('host --self-test passes with a working Claude', async () => {
  const out = await new Promise((resolve) => {
    const child = spawn(process.execPath, [HOST, '--self-test', '--live', '--provider', 'claude'], { env: { ...process.env, CLAUDE_PATH: MOCK } });
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    child.on('close', (code) => resolve({ code, text }));
  });
  assert.equal(out.code, 0, out.text);
  assert.match(out.text, /Model replied {2}: HELPER OK/);
  assert.match(out.text, /OK: the helper is ready/);
});
