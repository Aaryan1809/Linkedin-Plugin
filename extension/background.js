// Service worker: the bridge between the panel on LinkedIn and the helper on your PC.
// It builds the prompt, calls the helper (which talks to Ollama, a free API, or Claude Code), checks the draft,
// fixes it once if needed, and keeps a local history of everyone you analyzed.

import { DEFAULT_SETTINGS, NATIVE_HOST, mergeSettings, migrateSettings } from './lib/defaults.js';
import {
  buildAnalysisPrompt,
  buildRepairPrompt,
  failedChecks,
  finalizeResult,
  openingOf,
  parseModelJson,
  profileKey,
} from './lib/prompt.js';

// ---------- storage ----------

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return migrateSettings(mergeSettings(settings || {}, DEFAULT_SETTINGS));
}

async function getHistory() {
  const { history } = await chrome.storage.local.get('history');
  return history || {};
}

async function updateHistory(key, updater) {
  const history = await getHistory();
  const next = updater(history[key]);
  if (next === null) delete history[key];
  else history[key] = next;
  await chrome.storage.local.set({ history });
  return next;
}

// ---------- helper (native messaging) ----------

const HELP = {
  host_not_installed:
    'The helper is not installed (or Brave has not seen it yet). Run helper\\install.bat, then fully close and reopen Brave.',
  host_forbidden:
    'The helper is installed for a different extension ID. Run helper\\install.bat again and check the ID on brave://extensions.',
  host_crashed:
    'The helper stopped unexpectedly. Run "node helper\\host.js --self-test" in CMD to see why (Node.js must be installed).',
  not_logged_in: 'Claude Code is not logged in (it needs a Claude plan). Switch the provider to Ollama or a free API key on the Settings page.',
  usage_limit: 'The usage limit of this model is reached for now. Try again later, or switch provider on the Settings page.',
  timeout: 'The model took too long. Try again, use a smaller/faster model, or raise the timeout on the Settings page.',
  claude_not_found: 'Claude Code is not installed. Switch the provider to Ollama or a free API key on the Settings page.',
  ollama_not_running: 'Ollama is not running. Install it from https://ollama.com, start it, and run "ollama pull qwen2.5:7b" in CMD.',
  model_missing: 'That model is not available. For Ollama run "ollama pull <model>" in CMD; for an API key check the model name in helper\\config.json.',
  no_api_key: 'No API key yet. Put a free Groq or Gemini key into helper\\config.json (see the README), or switch to Ollama.',
  bad_api_key: 'The server refused your API key. Check the key in helper\\config.json.',
};

function hostError(code, message) {
  const err = new Error(message || HELP[code] || code);
  err.code = code;
  err.help = HELP[code] || '';
  return err;
}

function callHelper(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    let port;
    try {
      port = chrome.runtime.connectNative(NATIVE_HOST);
    } catch (e) {
      reject(hostError('host_not_installed', e.message));
      return;
    }
    const id = crypto.randomUUID();
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        port.disconnect();
      } catch {
        /* already closed */
      }
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, hostError('timeout')), timeoutMs);

    port.onMessage.addListener((msg) => {
      if (!msg || msg.id !== id) return;
      if (msg.ok) finish(resolve, msg);
      else finish(reject, hostError(msg.error || 'helper_error', msg.message));
    });
    port.onDisconnect.addListener(() => {
      const reason = (chrome.runtime.lastError && chrome.runtime.lastError.message) || '';
      let code = 'host_crashed';
      if (/not found/i.test(reason)) code = 'host_not_installed';
      else if (/forbidden/i.test(reason)) code = 'host_forbidden';
      finish(reject, hostError(code, `${HELP[code]}${reason ? ` (Brave said: ${reason})` : ''}`));
    });
    port.postMessage({ id, ...request });
  });
}

async function askModel(prompt, settings) {
  const e = settings.engine;
  const provider = e.provider;
  const model = provider === 'claude' ? e.model : provider === 'ollama' ? e.localModel : e.apiModel;
  const timeoutSec = Number(e.timeoutSec) || 300;
  const res = await callHelper(
    { type: 'generate', provider, model: (model || '').trim(), prompt, timeoutSec },
    (timeoutSec + 20) * 1000,
  );
  return res.text;
}

// ---------- analysis ----------

/** First sentences of the most recent drafts for other people, so new drafts do not sound the same. */
async function recentOpenings(excludeKey) {
  const history = await getHistory();
  return Object.values(history)
    .filter((e) => e.key !== excludeKey && e.result && e.result.message)
    .sort((a, b) => String(b.analyzedAt).localeCompare(String(a.analyzedAt)))
    .slice(0, 8)
    .map((e) => openingOf(e.editedMessage || e.result.message.body));
}

async function analyze({ profile, instruction, previousMessage }) {
  const settings = await getSettings();
  const key = profileKey(profile.url);
  const prompt = buildAnalysisPrompt({
    profile,
    settings,
    instruction,
    previousMessage,
    recentOpenings: await recentOpenings(key),
  });

  let raw = parseModelJson(await askModel(prompt, settings));
  let result = finalizeResult(raw, { settings, profile });
  let repaired = false;

  const problems = failedChecks(result);
  if (problems.length) {
    try {
      const fixedRaw = parseModelJson(await askModel(buildRepairPrompt(prompt, raw, problems), settings));
      const fixed = finalizeResult(fixedRaw, { settings, profile });
      if (failedChecks(fixed).length <= problems.length) {
        raw = fixedRaw;
        result = fixed;
        repaired = true;
      }
    } catch {
      /* keep the first draft and show its warnings */
    }
  }

  const entry = await updateHistory(key, (old) => ({
    key,
    url: profile.url,
    name: result.recipient.name || profile.name,
    headline: result.recipient.headline || profile.headline || '',
    degree: profile.degree || null,
    mode: settings.goal.mode,
    analyzedAt: new Date().toISOString(),
    status: (old && old.status) || 'drafted',
    noteSentAt: (old && old.noteSentAt) || null,
    messageSentAt: (old && old.messageSentAt) || null,
    repliedAt: (old && old.repliedAt) || null,
    result: { ...result, repaired },
    editedMessage: null,
    editedNote: null,
  }));
  return entry;
}

async function setStatus({ key, status }) {
  return updateHistory(key, (old) => {
    if (!old) return null;
    const now = new Date().toISOString();
    const next = { ...old, status };
    if (status === 'note_sent') next.noteSentAt = now;
    if (status === 'message_sent') next.messageSentAt = now;
    if (status === 'replied') next.repliedAt = now;
    return next;
  });
}

async function saveEdits({ key, editedMessage, editedNote }) {
  return updateHistory(key, (old) => {
    if (!old) return null;
    const next = { ...old };
    if (editedMessage !== undefined) next.editedMessage = editedMessage;
    if (editedNote !== undefined) next.editedNote = editedNote;
    return next;
  });
}

// ---------- messages from the panel and the Settings page ----------

const handlers = {
  async ping() {
    return callHelper({ type: 'ping' }, 30000);
  },
  analyze,
  async getEntry({ url }) {
    const history = await getHistory();
    return history[profileKey(url)] || null;
  },
  async getMode() {
    const settings = await getSettings();
    return { mode: settings.goal.mode, noteCharLimit: settings.writing.noteCharLimit };
  },
  setStatus,
  saveEdits,
  async deleteEntry({ key }) {
    await updateHistory(key, () => null);
    return true;
  },
  async openOptions() {
    await chrome.runtime.openOptionsPage();
    return true;
  },
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handler = msg && handlers[msg.type];
  if (!handler) return false;
  handler(msg)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) =>
      sendResponse({ ok: false, error: { code: err.code || 'error', message: err.message, help: err.help || '' } }),
    );
  return true; // keep the channel open for the async answer
});

// Toolbar button: open the panel on LinkedIn, or the Settings page anywhere else.
chrome.action.onClicked.addListener(async (tab) => {
  if (tab && tab.id && /^https:\/\/www\.linkedin\.com\//.test(tab.url || '')) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'togglePanel' });
      return;
    } catch {
      /* content script not loaded yet: fall through */
    }
  }
  chrome.runtime.openOptionsPage();
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
