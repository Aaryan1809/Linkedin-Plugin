#!/usr/bin/env node
// Native messaging host for the LinkedIn Outreach Assistant extension.
//
// Brave starts this program when the extension asks for it, talks to it over stdin/stdout,
// and closes it afterwards. It does exactly two things:
//   { type: "ping" }    -> reports that it works and which Claude Code it found
//   { type: "claude" }  -> runs `claude -p` (no tools) with the prompt and returns the text
//
// Run `node host.js --self-test` to check the setup, `--self-test --live` to also ask Claude once.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMessageReader, encodeMessage } from './lib/native-messaging.js';
import { findClaude, runClaude, claudeVersion, isValidModel, HelperError } from './lib/claude.js';

export const HELPER_VERSION = '1.0.0';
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
    return {
      ok: true,
      helperVersion: HELPER_VERSION,
      node: process.version,
      platform: process.platform,
      claudePath,
      claudeVersion: await claudeVersion({ claudePath, cwd: WORK_DIR }),
      logFile: LOG_FILE,
    };
  }

  if (type === 'claude') {
    const { prompt, model } = message;
    if (typeof prompt !== 'string' || !prompt.trim()) throw new HelperError('bad_request', 'Empty prompt.');
    if (prompt.length > MAX_PROMPT_CHARS) throw new HelperError('bad_request', 'Prompt is too long.');
    if (!isValidModel(model)) throw new HelperError('bad_request', 'Invalid model name.');
    const timeoutSec = Math.min(Math.max(Number(message.timeoutSec) || 180, 30), 600);
    log(`claude request: ${prompt.length} chars, model=${model || 'default'}`);
    const result = await runClaude({ claudePath, prompt, model, timeoutMs: timeoutSec * 1000, cwd: WORK_DIR, log });
    log(`claude ok in ${result.durationMs} ms${result.usedLegacyArgs ? ' (legacy flags)' : ''}`);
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

async function selfTest(live) {
  const print = (s) => process.stdout.write(`${s}\n`);
  print(`Helper version : ${HELPER_VERSION}`);
  print(`Node.js        : ${process.version}`);
  print(`Claude Code    : ${claudePath || 'NOT FOUND'}`);
  const version = await claudeVersion({ claudePath, cwd: WORK_DIR });
  print(`Claude version : ${version || 'could not run it'}`);
  print(`Log file       : ${LOG_FILE}`);
  if (!claudePath || !version) {
    print('\nFAIL: Claude Code could not be started. Open CMD, run "claude --version", then run install.bat again.');
    process.exitCode = 1;
    return;
  }
  if (live) {
    print('\nAsking Claude a one-line test question (uses a tiny bit of your plan)...');
    try {
      const res = await runClaude({
        claudePath,
        prompt: 'Reply with exactly: HELPER OK',
        timeoutMs: 120000,
        cwd: WORK_DIR,
        log,
      });
      print(`Claude replied : ${res.text.trim()} (${res.durationMs} ms)`);
    } catch (err) {
      print(`FAIL (${err.code}): ${err.message}`);
      if (err.code === 'not_logged_in') print('Open CMD, run "claude" and log in with your Claude account (/login), then try again.');
      process.exitCode = 1;
      return;
    }
  }
  print('\nOK: the helper is ready.');
}

const argv = process.argv.slice(2);
if (argv.includes('--self-test')) {
  selfTest(argv.includes('--live'));
} else {
  runHost();
}
