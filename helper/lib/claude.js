// Runs Claude Code in print mode (`claude -p`) with the user's own login.
// Every tool is turned off, so text from a LinkedIn profile (which could contain
// "prompt injection" instructions) can never make Claude run commands or read files.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Current Claude Code: no tools, no MCP servers, no slash commands, no saved session.
export const SAFE_ARGS = [
  '-p',
  '--output-format', 'json',
  '--tools', '',
  '--strict-mcp-config',
  '--no-session-persistence',
  '--disable-slash-commands',
];

// Older Claude Code versions that do not know the flags above.
export const LEGACY_ARGS = [
  '-p',
  '--output-format', 'json',
  '--disallowedTools',
  'Bash,PowerShell,Edit,Write,MultiEdit,NotebookEdit,Read,Glob,Grep,WebFetch,WebSearch,Task,Agent,TodoWrite',
];

// Letters, digits and . _ - : / [ ]  (so "llama3.1:8b" and "meta-llama/llama-3.3-70b" are fine).
const MODEL_PATTERN = /^[A-Za-z0-9._\-:/[\]]{1,100}$/;

export class HelperError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export function isValidModel(model) {
  return model === undefined || model === null || model === '' || model === 'default' || MODEL_PATTERN.test(model);
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Find the Claude Code executable. Order: config.json, CLAUDE_PATH, PATH, usual install folders. */
export function findClaude({ config = {}, env = process.env, platform = process.platform } = {}) {
  const candidates = [];
  if (config.claudePath) candidates.push(config.claudePath);
  if (env.CLAUDE_PATH) candidates.push(env.CLAUDE_PATH);

  const isWin = platform === 'win32';
  const names = isWin ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const pathVar = env.PATH || env.Path || '';
  for (const dir of pathVar.split(isWin ? ';' : ':')) {
    if (!dir) continue;
    for (const name of names) candidates.push(path.join(dir.replace(/^"|"$/g, ''), name));
  }
  if (isWin) {
    if (env.USERPROFILE) candidates.push(path.join(env.USERPROFILE, '.local', 'bin', 'claude.exe'));
    if (env.APPDATA) candidates.push(path.join(env.APPDATA, 'npm', 'claude.cmd'));
  } else if (env.HOME) {
    candidates.push(path.join(env.HOME, '.local', 'bin', 'claude'));
    candidates.push(path.join(env.HOME, '.claude', 'local', 'claude'));
  }
  return candidates.find(isFile) || null;
}

/** Work out how to start Claude: .exe directly, .cmd/.bat (npm installs on Windows) through cmd.exe. */
export function buildSpawn(claudePath, args, platform = process.platform) {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(claudePath)) {
    // Node needs shell:true for .cmd files. Arguments are fixed strings from this file,
    // never text from the web page (that goes through stdin), so quoting stays simple.
    const quoted = args.map((a) => (a === '' ? '""' : /[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a));
    return { command: `"${claudePath}"`, args: quoted, options: { shell: true, windowsHide: true } };
  }
  return { command: claudePath, args: [...args], options: { shell: false, windowsHide: true } };
}

function killTree(child, platform) {
  if (!child || child.exitCode !== null) return;
  if (platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } catch {
      child.kill();
    }
  } else {
    child.kill('SIGTERM');
  }
}

/** Run a process, feed stdin, collect output. Resolves { code, stdout, stderr }. */
export function runProcess({ command, args, options, input, timeoutMs, cwd, env, platform = process.platform }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, { ...options, cwd, env: env || process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      reject(new HelperError('spawn_failed', `Could not start Claude Code: ${err.message}`));
      return;
    }
    const out = [];
    const errOut = [];
    let outBytes = 0;
    const LIMIT = 10 * 1024 * 1024;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child, platform);
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      outBytes += d.length;
      if (outBytes <= LIMIT) out.push(d);
    });
    child.stderr.on('data', (d) => {
      if (errOut.length < 200) errOut.push(d);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new HelperError('spawn_failed', `Could not start Claude Code: ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new HelperError('timeout', `Claude Code did not answer within ${Math.round(timeoutMs / 1000)} seconds.`));
        return;
      }
      resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(errOut).toString('utf8') });
    });

    child.stdin.on('error', () => {}); // process may exit before reading everything
    if (input !== undefined) child.stdin.end(Buffer.from(input, 'utf8'));
    else child.stdin.end();
  });
}

/** Parse the single JSON object printed by `claude -p --output-format json`. */
export function parseClaudeJson(stdout) {
  const text = (stdout || '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // Some setups print warnings first: take the last line that is a JSON object.
    const lines = text.split(/\r?\n/).reverse();
    for (const line of lines) {
      const t = line.trim();
      if (t.startsWith('{') && t.endsWith('}')) {
        try {
          return JSON.parse(t);
        } catch {
          /* keep looking */
        }
      }
    }
  }
  return null;
}

const LOGIN_PATTERN = /not logged in|please run \/login|\/login|invalid api key|authentication_error|oauth token|unauthori[sz]ed|credit balance/i;
const LIMIT_PATTERN = /usage limit|rate limit|limit reached|resets? at|5-hour limit|weekly limit/i;
const UNKNOWN_OPTION_PATTERN = /unknown option|unrecognized option|error: option|unexpected argument/i;

export function classifyFailure(message) {
  if (LOGIN_PATTERN.test(message)) return 'not_logged_in';
  if (LIMIT_PATTERN.test(message)) return 'usage_limit';
  return 'claude_error';
}

/**
 * Ask Claude Code one question. Returns { text, durationMs, usedLegacyArgs }.
 */
export async function runClaude({
  claudePath,
  prompt,
  model,
  timeoutMs = 180000,
  cwd,
  env,
  platform = process.platform,
  log = () => {},
}) {
  if (!claudePath) {
    throw new HelperError('claude_not_found', 'Claude Code was not found on this PC. Run helper\\install.bat again, or check that `claude` works in CMD.');
  }
  if (!isValidModel(model)) throw new HelperError('bad_request', 'Invalid model name.');

  const attempt = async (baseArgs) => {
    const args = [...baseArgs];
    if (model && model !== 'default') args.push('--model', model);
    const spec = buildSpawn(claudePath, args, platform);
    const started = Date.now();
    const res = await runProcess({ ...spec, input: prompt, timeoutMs, cwd, env, platform });
    return { ...res, elapsed: Date.now() - started };
  };

  let usedLegacyArgs = false;
  let res = await attempt(SAFE_ARGS);
  if (res.code !== 0 && UNKNOWN_OPTION_PATTERN.test(res.stderr) && !parseClaudeJson(res.stdout)) {
    log(`claude rejected new flags, retrying with legacy flags: ${res.stderr.slice(0, 300)}`);
    usedLegacyArgs = true;
    res = await attempt(LEGACY_ARGS);
  }

  const parsed = parseClaudeJson(res.stdout);
  if (!parsed) {
    const msg = (res.stderr || res.stdout || `exit code ${res.code}`).trim().slice(0, 800);
    throw new HelperError(classifyFailure(msg), `Claude Code failed: ${msg}`);
  }
  if (parsed.is_error || (parsed.subtype && parsed.subtype !== 'success')) {
    const msg = String(parsed.result || parsed.error || parsed.subtype || 'unknown error').slice(0, 800);
    throw new HelperError(classifyFailure(msg), `Claude Code returned an error: ${msg}`);
  }
  if (typeof parsed.result !== 'string') {
    throw new HelperError('claude_error', 'Claude Code returned no text.');
  }
  return { text: parsed.result, durationMs: parsed.duration_ms || res.elapsed, usedLegacyArgs };
}

/** `claude --version`, or null if it cannot be run. */
export async function claudeVersion({ claudePath, cwd, env, platform = process.platform }) {
  if (!claudePath) return null;
  try {
    const spec = buildSpawn(claudePath, ['--version'], platform);
    const res = await runProcess({ ...spec, timeoutMs: 20000, cwd, env, platform });
    return res.code === 0 ? res.stdout.trim().split(/\r?\n/)[0] : null;
  } catch {
    return null;
  }
}
