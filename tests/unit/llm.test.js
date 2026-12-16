import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isValidModel } from '../../helper/lib/claude.js';
import { runOllama, runOpenAICompatible, runModel, checkOllama } from '../../helper/lib/llm.js';
import { createMessageReader, encodeMessage } from '../../helper/lib/native-messaging.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** A tiny fake model server speaking both the Ollama and the OpenAI-compatible API. */
function fakeServer(handler) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const parsed = body ? JSON.parse(body) : null;
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: parsed });
      const out = handler({ method: req.method, url: req.url, body: parsed, headers: req.headers, count: seen.length });
      res.writeHead(out.status || 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out.json));
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close() })),
  );
}

test('model names like llama3.1:8b and org/model are accepted, shell tricks are not', () => {
  assert.ok(isValidModel('qwen2.5:7b'));
  assert.ok(isValidModel('meta-llama/llama-3.3-70b-instruct:free'));
  assert.ok(isValidModel(''));
  assert.ok(!isValidModel('x; rm -rf /'));
  assert.ok(!isValidModel('a b'));
});

test('runOllama sends JSON mode, a big context window and returns the text', async () => {
  const srv = await fakeServer(() => ({ json: { message: { content: '{"ok":true}' }, total_duration: 2e9 } }));
  try {
    const res = await runOllama({ prompt: 'hello', model: 'llama3.1:8b', config: { baseUrl: srv.url }, timeoutMs: 5000 });
    assert.equal(res.text, '{"ok":true}');
    assert.equal(res.durationMs, 2000);
    const b = srv.seen[0].body;
    assert.equal(srv.seen[0].url, '/api/chat');
    assert.equal(b.model, 'llama3.1:8b');
    assert.equal(b.format, 'json');
    assert.equal(b.stream, false);
    assert.ok(b.options.num_ctx >= 8192);
    assert.deepEqual(b.messages, [{ role: 'user', content: 'hello' }]);
  } finally {
    srv.close();
  }
});

test('runOllama falls back to the configured model and explains a missing model', async () => {
  const srv = await fakeServer(() => ({ status: 404, json: { error: "model 'qwen2.5:7b' not found" } }));
  try {
    await assert.rejects(
      runOllama({ prompt: 'x', model: '', config: { baseUrl: srv.url }, timeoutMs: 5000 }),
      (err) => err.code === 'model_missing' && /ollama pull qwen2\.5:7b/.test(err.message),
    );
  } finally {
    srv.close();
  }
});

test('runOllama says so when Ollama is not running', async () => {
  await assert.rejects(
    runOllama({ prompt: 'x', config: { baseUrl: 'http://127.0.0.1:1' }, timeoutMs: 3000 }),
    (err) => err.code === 'ollama_not_running',
  );
  assert.deepEqual(await checkOllama({ baseUrl: 'http://127.0.0.1:1' }), { reachable: false, baseUrl: 'http://127.0.0.1:1', models: [] });
});

test('checkOllama lists installed models', async () => {
  const srv = await fakeServer(() => ({ json: { models: [{ name: 'qwen2.5:7b' }, { name: 'llama3.1:8b' }] } }));
  try {
    const res = await checkOllama({ baseUrl: srv.url });
    assert.equal(res.reachable, true);
    assert.deepEqual(res.models, ['qwen2.5:7b', 'llama3.1:8b']);
  } finally {
    srv.close();
  }
});

test('runOpenAICompatible sends the Bearer key and JSON mode', async () => {
  const srv = await fakeServer(() => ({ json: { choices: [{ message: { content: '{"a":1}' } }] } }));
  try {
    const res = await runOpenAICompatible({ prompt: 'hi', config: { baseUrl: `${srv.url}/v1/`, apiKey: 'k123', model: 'm1' }, timeoutMs: 5000 });
    assert.equal(res.text, '{"a":1}');
    assert.equal(srv.seen[0].url, '/v1/chat/completions');
    assert.equal(srv.seen[0].headers.authorization, 'Bearer k123');
    assert.equal(srv.seen[0].body.model, 'm1');
    assert.deepEqual(srv.seen[0].body.response_format, { type: 'json_object' });
  } finally {
    srv.close();
  }
});

test('runOpenAICompatible retries without JSON mode when the server rejects it', async () => {
  const srv = await fakeServer(({ body }) =>
    body.response_format
      ? { status: 400, json: { error: { message: 'response_format is not supported' } } }
      : { json: { choices: [{ message: { content: 'plain' } }] } },
  );
  try {
    const res = await runOpenAICompatible({ prompt: 'hi', config: { baseUrl: srv.url, apiKey: 'k' }, timeoutMs: 5000 });
    assert.equal(res.text, 'plain');
    assert.equal(srv.seen.length, 2);
  } finally {
    srv.close();
  }
});

test('runOpenAICompatible classifies key, limit and missing-key errors', async () => {
  await assert.rejects(runOpenAICompatible({ prompt: 'x', config: { baseUrl: 'https://example.invalid/v1', apiKey: '' } }), (e) => e.code === 'no_api_key');
  for (const [status, code] of [[401, 'bad_api_key'], [429, 'usage_limit'], [500, 'llm_error']]) {
    const srv = await fakeServer(() => ({ status, json: { error: { message: 'nope' } } }));
    try {
      await assert.rejects(runOpenAICompatible({ prompt: 'x', config: { baseUrl: srv.url, apiKey: 'k' }, timeoutMs: 5000 }), (e) => e.code === code, `status ${status}`);
    } finally {
      srv.close();
    }
  }
});

test('a local server needs no API key', async () => {
  const srv = await fakeServer(() => ({ json: { choices: [{ message: { content: 'ok' } }] } }));
  try {
    const res = await runOpenAICompatible({ prompt: 'x', config: { baseUrl: srv.url }, timeoutMs: 5000 });
    assert.equal(res.text, 'ok');
  } finally {
    srv.close();
  }
});

test('runModel rejects unknown providers', async () => {
  await assert.rejects(runModel({ provider: 'nope', prompt: 'x' }), (e) => e.code === 'bad_request');
});

test('the host serves a "generate" request through Ollama over native messaging', async () => {
  const srv = await fakeServer(() => ({ json: { message: { content: 'HELPER OK' } } }));
  try {
    const cfgDir = path.join(os.tmpdir(), `cfg-${process.pid}`);
    const replies = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(ROOT, 'helper/host.js')], {
        env: { ...process.env, CLAUDE_PATH: '/nonexistent', LINKEDIN_HELPER_CONFIG_JSON: JSON.stringify({ ollama: { baseUrl: srv.url } }), TMPDIR: cfgDir },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const out = [];
      const feed = createMessageReader((m) => {
        out.push(m);
        if (out.length === 2) child.stdin.end();
      });
      child.stdout.on('data', feed);
      child.on('error', reject);
      child.on('close', () => resolve(out));
      child.stdin.write(encodeMessage({ id: 'p', type: 'ping' }));
      child.stdin.write(encodeMessage({ id: 'g', type: 'generate', provider: 'ollama', model: '', prompt: 'Reply with exactly: HELPER OK' }));
    });
    const byId = Object.fromEntries(replies.map((r) => [r.id, r]));
    assert.equal(byId.p.ok, true);
    assert.equal(byId.p.ollama.reachable, true);
    assert.equal(byId.g.ok, true);
    assert.equal(byId.g.text, 'HELPER OK');
  } finally {
    srv.close();
  }
});
