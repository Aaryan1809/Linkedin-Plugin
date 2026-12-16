// Free / non-Claude model providers for the helper.
//
//   ollama  : a model running on your own PC (Ollama, https://ollama.com). Free, private, offline.
//   openai  : any "OpenAI-compatible" chat endpoint. Works with the free tiers of Groq, Google Gemini,
//             OpenRouter (":free" models), and with LM Studio / llama.cpp servers on your PC.
//   claude  : your Claude Code login (needs a Claude plan). Still supported, no longer required.
//
// All three take one prompt and return the model's text. No tools are involved, so text inside a
// LinkedIn profile ("prompt injection") can only change what the model writes, never run anything.
// Server addresses and the API key come only from helper/config.json, never from the web page.

import { HelperError, isValidModel, runClaude } from './claude.js';

export const PROVIDERS = ['claude', 'ollama', 'openai'];

export const DEFAULTS = {
  ollama: { baseUrl: 'http://127.0.0.1:11434', model: 'qwen2.5:7b', numCtx: 8192 },
  // Google Gemini's OpenAI-compatible endpoint (free tier). Groq: https://api.groq.com/openai/v1 + llama-3.3-70b-versatile
  openai: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', apiKey: '' },
};

const trimUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
const pickModel = (model, fallback) => (model && model !== 'default' ? model : fallback);

/** POST/GET JSON with a timeout. Throws HelperError('timeout' | 'unreachable'). */
async function httpJson(url, { method = 'POST', headers = {}, body, timeoutMs, fetchImpl = fetch }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON, keep the text for the error message */
    }
    return { status: res.status, ok: res.ok, json, text };
  } catch (err) {
    if (ctrl.signal.aborted) throw new HelperError('timeout', `The model did not answer within ${Math.round(timeoutMs / 1000)} seconds.`);
    const why = (err && err.cause && err.cause.code) || (err && err.message) || 'network error';
    throw new HelperError('unreachable', `Could not reach ${url} (${why}).`);
  } finally {
    clearTimeout(timer);
  }
}

function errorText(res) {
  const j = res.json;
  const msg = (j && (typeof j.error === 'string' ? j.error : j.error && j.error.message)) || res.text || `HTTP ${res.status}`;
  return String(msg).slice(0, 500);
}

/** Ollama: POST /api/chat with JSON mode. */
export async function runOllama({ prompt, model, config = {}, timeoutMs = 300000, fetchImpl }) {
  const cfg = { ...DEFAULTS.ollama, ...config };
  const name = pickModel(model, cfg.model);
  const base = trimUrl(cfg.baseUrl);
  let res;
  try {
    res = await httpJson(`${base}/api/chat`, {
      timeoutMs,
      fetchImpl,
      body: {
        model: name,
        stream: false,
        format: 'json',
        keep_alive: '10m',
        messages: [{ role: 'user', content: prompt }],
        // The default context window is tiny and would silently cut the profile off.
        options: { num_ctx: Number(cfg.numCtx) || 8192, temperature: 0.7 },
      },
    });
  } catch (err) {
    if (err.code === 'unreachable') {
      throw new HelperError('ollama_not_running', `Ollama is not running at ${base}. Install it from https://ollama.com, start it, then run: ollama pull ${name}`);
    }
    throw err;
  }
  if (res.status === 404 || (!res.ok && /not found/i.test(errorText(res)))) {
    throw new HelperError('model_missing', `Ollama does not have the model "${name}". Run this in CMD: ollama pull ${name}`);
  }
  if (!res.ok) throw new HelperError('llm_error', `Ollama error: ${errorText(res)}`);
  const text = res.json && res.json.message && res.json.message.content;
  if (typeof text !== 'string' || !text.trim()) throw new HelperError('llm_error', 'Ollama returned no text.');
  const ns = res.json.total_duration;
  return { text, durationMs: ns ? Math.round(ns / 1e6) : undefined };
}

/** Any OpenAI-compatible endpoint: POST {baseUrl}/chat/completions with a Bearer key. */
export async function runOpenAICompatible({ prompt, model, config = {}, timeoutMs = 120000, fetchImpl }) {
  const cfg = { ...DEFAULTS.openai, ...config };
  const name = pickModel(model, cfg.model);
  const base = trimUrl(cfg.baseUrl);
  if (!base) throw new HelperError('no_api_key', 'No server address set. Add "openai": { "baseUrl": ... } to helper\\config.json.');
  const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])([:/]|$)/i.test(base);
  if (!cfg.apiKey && !local) {
    throw new HelperError('no_api_key', 'No API key set. Add it as "apiKey" under "openai" in helper\\config.json (see the README for free keys).');
  }
  const headers = cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {};
  const body = { model: name, temperature: 0.7, messages: [{ role: 'user', content: prompt }] };

  const post = (extra) => httpJson(`${base}/chat/completions`, { timeoutMs, fetchImpl, headers, body: { ...body, ...extra } });
  let res = await post({ response_format: { type: 'json_object' } });
  if (res.status === 400 && /response_format|json_object|json mode/i.test(res.text)) res = await post({}); // server has no JSON mode

  if (res.status === 401 || res.status === 403) throw new HelperError('bad_api_key', `The server refused the API key (HTTP ${res.status}): ${errorText(res)}`);
  if (res.status === 429) throw new HelperError('usage_limit', `Free limit reached for now: ${errorText(res)}`);
  if (res.status === 404) throw new HelperError('model_missing', `The server does not know the model "${name}": ${errorText(res)}`);
  if (!res.ok) throw new HelperError('llm_error', `Model server error (HTTP ${res.status}): ${errorText(res)}`);
  const choice = res.json && res.json.choices && res.json.choices[0];
  const text = choice && choice.message && choice.message.content;
  if (typeof text !== 'string' || !text.trim()) throw new HelperError('llm_error', 'The model returned no text.');
  return { text };
}

/** Which Ollama models are installed? Short timeout so a missing Ollama never blocks the test button. */
export async function checkOllama(config = {}, fetchImpl) {
  const base = trimUrl({ ...DEFAULTS.ollama, ...config }.baseUrl);
  try {
    const res = await httpJson(`${base}/api/tags`, { method: 'GET', timeoutMs: 2500, fetchImpl });
    const models = ((res.json && res.json.models) || []).map((m) => m.name).filter(Boolean);
    return { reachable: res.ok, baseUrl: base, models };
  } catch {
    return { reachable: false, baseUrl: base, models: [] };
  }
}

export function describeOpenAI(config = {}) {
  const cfg = { ...DEFAULTS.openai, ...config };
  return { baseUrl: trimUrl(cfg.baseUrl), model: cfg.model, hasKey: Boolean(cfg.apiKey) };
}

/** One entry point for the host. Returns { text, durationMs }. */
export async function runModel({ provider = 'ollama', prompt, model, timeoutMs, config = {}, claudePath, cwd, log, fetchImpl }) {
  if (!PROVIDERS.includes(provider)) throw new HelperError('bad_request', `Unknown provider: ${provider}`);
  if (!isValidModel(model)) throw new HelperError('bad_request', 'Invalid model name.');
  const started = Date.now();
  let out;
  if (provider === 'claude') out = await runClaude({ claudePath, prompt, model, timeoutMs, cwd, log });
  else if (provider === 'ollama') out = await runOllama({ prompt, model, config: config.ollama, timeoutMs, fetchImpl });
  else out = await runOpenAICompatible({ prompt, model, config: config.openai, timeoutMs, fetchImpl });
  return { text: out.text, durationMs: out.durationMs || Date.now() - started, usedLegacyArgs: out.usedLegacyArgs };
}
