#!/usr/bin/env node
// Native messaging host for the LinkedIn Outreach Assistant extension.
//
// Brave starts this program when the extension asks for it, talks to it over stdin/stdout,
// and closes it afterwards. It does exactly two things:
//   { type: "ping" }      -> reports that it works and which model providers are ready
//   { type: "generate" }  -> sends the prompt to the chosen provider and returns the text:
//                              ollama (local, free) | openai (any OpenAI-compatible server, e.g. free
//                              Groq / Gemini keys) | claude (`claude -p`, no tools, needs a Claude plan)
//   { type: "claude" }    -> same as generate with provider "claude" (older extension versions)
//
// Run `node host.js --self-test` to check the setup, `--self-test --live` to also ask Claude once.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMessageReader, encodeMessage } from './lib/native-messaging.js';
import { findClaude, claudeVersion, isValidModel, HelperError } from './lib/claude.js';
import { runModel, checkOllama, describeOpenAI, PROVIDERS, DEFAULTS } from './lib/llm.js';

export const HELPER_VERSION = '1.1.0';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORK_DIR = path.join(os.tmpdir(), 'linkedin-outreach-helper');
const LOG_FILE = path.join(WORK_DIR, 'helper.log');
const MAX_PROMPT_CHARS = 250000;

fs.mkdirSync(WORK_DIR, { recursive: true });

function log(line) {
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 1024 * 1024) fs.renameSync(LOG_FILE, `${LOG_FILE}.old`);
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
  } catch {
    /* logging must never break the host */
  }
}

function loadConfig() {
  if (process.env.LINKEDIN_HELPER_CONFIG_JSON) {
    try {
      return JSON.parse(process.env.LINKEDIN_HELPER_CONFIG_JSON); // used by the tests
    } catch {
      return {};
    }
  }
  try {
    const raw = fs.readFileSync(path.join(HERE, 'config.json'), 'utf8').replace(/^﻿/, '');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

const config = loadConfig();
const claudePath = findClaude({ config });

async function handle(message) {
  if (message.__invalid) return { ok: false, error: 'bad_request', message: `Invalid message (${message.__invalid}).` };
  const { type } = message;

  if (type === 'ping') {
    const [version, ollama] = await Promise.all([claudeVersion({ claudePath, cwd: WORK_DIR }), checkOllama(config.ollama)]);
    return {
      ok: true,
      helperVersion: HELPER_VERSION,
      node: process.version,
      platform: process.platform,
      claudePath,
      claudeVersion: version,
      ollama: { ...ollama, wantedModel: (config.ollama && config.ollama.model) || DEFAULTS.ollama.model },
      openai: describeOpenAI(config.openai),
      logFile: LOG_FILE,
    };
  }

  if (type === 'generate' || type === 'claude') {
    const provider = type === 'claude' ? 'claude' : message.provider || 'ollama';
    const { prompt, model } = message;
    if (!PROVIDERS.includes(provider)) throw new HelperError('bad_request', `Unknown provider: ${provider}`);
    if (typeof prompt !== 'string' || !prompt.trim()) throw new HelperError('bad_request', 'Empty prompt.');
    if (prompt.length > MAX_PROMPT_CHARS) throw new HelperError('bad_request', 'Prompt is too long.');
    if (!isValidModel(model)) throw new HelperError('bad_request', 'Invalid model name.');
    const timeoutSec = Math.min(Math.max(Number(message.timeoutSec) || 180, 30), 600);
    log(`${provider} request: ${prompt.length} chars, model=${model || 'default'}`);
    const result = await runModel({ provider, prompt, model, timeoutMs: timeoutSec * 1000, config, claudePath, cwd: WORK_DIR, log });
    log(`${provider} ok in ${result.durationMs} ms${result.usedLegacyArgs ? ' (legacy flags)' : ''}`);
    return { ok: true, text: result.text, durationMs: result.durationMs };
  }

  return { ok: false, error: 'bad_request', message: `Unknown request type: ${type}` };
}

function runHost() {
  log(`host started (node ${process.version}, claude=${claudePath || 'NOT FOUND'})`);
  const children = new Set();
  const send = (obj) => {
    try {
      process.stdout.write(encodeMessage(obj));
    } catch (err) {
      log(`write failed: ${err.message}`);
    }
  };
  // Anything printed by accident must not corrupt the message channel.
  console.log = (...a) => log(`console: ${a.join(' ')}`);

  const feed = createMessageReader((message) => {
    const id = message && message.id;
    const job = handle(message)
      .then((res) => send({ id, ...res }))
      .catch((err) => {
        const code = err instanceof HelperError ? err.code : 'helper_error';
        log(`error ${code}: ${err.message}`);
        send({ id, ok: false, error: code, message: err.message });
      })
      .finally(() => children.delete(job));
    children.add(job);
  });
  process.stdin.on('data', feed);
  process.stdin.on('end', () => {
    log('browser closed the connection');
    Promise.allSettled([...children]).then(() => process.exit(0));
  });
}

async function selfTest(live, provider) {
  const print = (s) => process.stdout.write(`${s}\n`);
  print(`Helper version : ${HELPER_VERSION}`);
  print(`Node.js        : ${process.version}`);
  print(`Log file       : ${LOG_FILE}`);

  const ollama = await checkOllama(config.ollama);
  print(`Ollama         : ${ollama.reachable ? `running at ${ollama.baseUrl}, models: ${ollama.models.join(', ') || 'none installed'}` : `not running at ${ollama.baseUrl}`}`);
  const oa = describeOpenAI(config.openai);
  print(`OpenAI-style   : ${oa.baseUrl} / ${oa.model} / API key ${oa.hasKey ? 'set' : 'not set'}`);
  const version = await claudeVersion({ claudePath, cwd: WORK_DIR });
  print(`Claude Code    : ${version ? `${claudePath} (${version})` : 'not available (that is fine, it is optional)'}`);

  const ready = ollama.reachable || oa.hasKey || Boolean(version);
  if (!ready) {
    print('\nNo model is ready yet. Free options: install Ollama (https://ollama.com) and run "ollama pull qwen2.5:7b",');
    print('or put a free Groq / Gemini API key into helper\\config.json. See the README.');
  }
  if (live) {
    print(`\nAsking the "${provider}" provider a one-line test question...`);
    try {
      const res = await runModel({ provider, prompt: 'Reply with exactly: HELPER OK', timeoutMs: 180000, config, claudePath, cwd: WORK_DIR, log });
      print(`Model replied  : ${res.text.trim()} (${res.durationMs} ms)`);
    } catch (err) {
      print(`FAIL (${err.code}): ${err.message}`);
      process.exitCode = 1;
      return;
    }
  }
  print('\nOK: the helper is ready.');
}

/** `node host.js --set-key KEY`: store the API key in helper/config.json (git-ignored), never in the browser. */
function setKey(key) {
  const file = path.join(HERE, 'config.json');
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    /* no config yet: start fresh */
  }
  cfg.openai = { ...DEFAULTS.openai, ...(cfg.openai || {}), apiKey: key.trim() };
  fs.writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
  process.stdout.write(`Saved the API key to ${file}\nServer: ${cfg.openai.baseUrl}\nModel : ${cfg.openai.model}\nCheck it with: node helper\\host.js --self-test --live --provider openai\n`);
}

const argv = process.argv.slice(2);
if (argv.includes('--set-key')) {
  const key = argv[argv.indexOf('--set-key') + 1];
  if (!key || key.startsWith('--')) {
    process.stdout.write('Usage: node helper\\host.js --set-key YOUR_API_KEY\n');
    process.exitCode = 1;
  } else {
    setKey(key);
  }
} else if (argv.includes('--self-test')) {
  const i = argv.indexOf('--provider');
  selfTest(argv.includes('--live'), i >= 0 && argv[i + 1] ? argv[i + 1] : config.provider || 'openai');
} else {
  runHost();
}
