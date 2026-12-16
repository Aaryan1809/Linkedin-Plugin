import { DEFAULT_SETTINGS, mergeSettings, migrateSettings } from '../lib/defaults.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  keys.slice(0, -1).forEach((k) => {
    if (typeof o[k] !== 'object' || o[k] === null) o[k] = {};
    o = o[k];
  });
  o[keys[keys.length - 1]] = value;
}

let settings = mergeSettings({}, DEFAULT_SETTINGS);
let dirty = false;

function fillForm() {
  for (const el of $$('[data-path]')) {
    const value = getPath(settings, el.dataset.path);
    if (el.type === 'radio') el.checked = String(value) === el.value;
    else el.value = value == null ? '' : String(value);
  }
}

function readForm() {
  const next = structuredClone(settings);
  for (const el of $$('[data-path]')) {
    if (el.type === 'radio') {
      if (el.checked) setPath(next, el.dataset.path, el.value);
      continue;
    }
    let value = el.value;
    if (el.type === 'number' || el.dataset.path === 'writing.noteCharLimit') value = Number(value);
    setPath(next, el.dataset.path, value);
  }
  return next;
}

function markDirty() {
  dirty = true;
  $('#saveState').textContent = 'Unsaved changes';
}

async function save() {
  settings = readForm();
  await chrome.storage.local.set({ settings });
  dirty = false;
  $('#saveState').textContent = 'Saved';
  setTimeout(() => {
    if (!dirty) $('#saveState').textContent = '';
  }, 2500);
}

async function load() {
  const stored = await chrome.storage.local.get('settings');
  settings = migrateSettings(mergeSettings(stored.settings || {}, DEFAULT_SETTINGS));
  fillForm();
}

// ---------- tabs ----------

function showTab(name) {
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${name}`));
  if (name === 'log') renderLog();
  history.replaceState(null, '', `#${name}`);
}

// ---------- connection test ----------

function showProvider() {
  const provider = $('#provider').value;
  $$('.prov').forEach((el) => el.classList.toggle('hidden', el.dataset.prov !== provider));
}

async function testConnection() {
  const result = $('#testResult');
  const details = $('#testDetails');
  result.textContent = 'Testing...';
  result.className = 'muted';
  details.classList.add('hidden');
  const provider = $('#provider').value;
  const res = await chrome.runtime.sendMessage({ type: 'ping' });
  if (res && res.ok) {
    const d = res.data;
    const o = d.ollama || {};
    const a = d.openai || {};
    const wanted = ($('[data-path="engine.localModel"]').value || '').trim() || o.wantedModel;
    let good = false;
    let text = '';
    if (provider === 'ollama') {
      const have = (o.models || []).some((m) => m === wanted || m.startsWith(`${wanted}:`));
      good = Boolean(o.reachable && have);
      text = good
        ? `Connected. Ollama is running and has ${wanted}.`
        : o.reachable
          ? `Ollama is running, but the model ${wanted} is not installed. Run in CMD: ollama pull ${wanted}`
          : 'The helper works, but Ollama is not running. Install it from https://ollama.com and start it.';
    } else if (provider === 'openai') {
      good = Boolean(a.hasKey || /^https?:\/\/(127\.0\.0\.1|localhost)/i.test(a.baseUrl || ''));
      text = good ? `Helper works. Will use ${a.model} at ${a.baseUrl}.` : 'The helper works, but no API key is set in helper\\config.json yet.';
    } else {
      good = Boolean(d.claudeVersion);
      text = good ? 'Connected. The helper and Claude Code are working.' : 'The helper works, but it could not start Claude Code.';
    }
    result.textContent = text;
    result.className = good ? 'good' : 'bad';
    details.textContent = [
      `Helper version : ${d.helperVersion}`,
      `Node.js        : ${d.node}`,
      `Ollama         : ${o.reachable ? `running, models: ${(o.models || []).join(', ') || 'none'}` : 'not running'} (${o.baseUrl || ''})`,
      `API server     : ${a.baseUrl} / ${a.model} / key ${a.hasKey ? 'set' : 'not set'}`,
      `Claude Code    : ${d.claudeVersion ? `${d.claudePath} (${d.claudeVersion})` : 'not available'}`,
      `Helper log     : ${d.logFile}`,
    ].join('\n');
  } else {
    const e = (res && res.error) || { message: 'No answer from the extension.' };
    result.textContent = e.help || e.message;
    result.className = 'bad';
    details.textContent = e.message;
  }
  details.classList.remove('hidden');
}

// ---------- outreach log ----------

const STATUS = { drafted: 'Draft ready', note_sent: 'Request sent', message_sent: 'Message sent', replied: 'Replied' };
const DAY = 86400000;

function followUpDue(e) {
  if (e.status === 'replied') return false;
  if (e.messageSentAt) return Date.now() - new Date(e.messageSentAt).getTime() >= 6 * DAY;
  return false;
}

function fmtDate(iso) {
  return iso ? new Date(iso).toLocaleDateString() : '';
}

async function getEntries() {
  const { history = {} } = await chrome.storage.local.get('history');
  return Object.values(history).sort((a, b) => String(b.analyzedAt).localeCompare(String(a.analyzedAt)));
}

async function renderLog() {
  const onlyDue = $('#onlyDue').checked;
  const entries = (await getEntries()).filter((e) => !onlyDue || followUpDue(e));
  const body = $('#logBody');
  body.textContent = '';
  for (const e of entries) {
    const tr = document.createElement('tr');
    const nameTd = document.createElement('td');
    const a = document.createElement('a');
    a.href = e.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = e.name || e.key;
    nameTd.append(a);
    const sub = document.createElement('div');
    sub.className = 'muted';
    sub.textContent = e.headline || '';
    nameTd.append(sub);

    const statusTd = document.createElement('td');
    statusTd.textContent = STATUS[e.status] || e.status;
    if (followUpDue(e)) {
      const due = document.createElement('span');
      due.className = 'due';
      due.textContent = 'Follow up';
      statusTd.append(' ', due);
    }
    const analyzedTd = document.createElement('td');
    analyzedTd.textContent = fmtDate(e.analyzedAt);
    const sentTd = document.createElement('td');
    sentTd.textContent = fmtDate(e.messageSentAt || e.noteSentAt);

    const actTd = document.createElement('td');
    const del = document.createElement('button');
    del.className = 'link';
    del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: 'deleteEntry', key: e.key });
      renderLog();
    });
    actTd.append(del);

    tr.append(nameTd, statusTd, analyzedTd, sentTd, actTd);
    body.append(tr);
  }
  $('#logEmpty').classList.toggle('hidden', entries.length > 0);
}

async function exportCsv() {
  const entries = await getEntries();
  const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const rows = [['Name', 'Headline', 'Profile', 'Type', 'Status', 'Analyzed', 'Request sent', 'Message sent', 'Replied', 'Message']];
  for (const e of entries) {
    rows.push([
      e.name, e.headline, e.url, e.result && e.result.recipientTypeLabel, STATUS[e.status] || e.status,
      e.analyzedAt, e.noteSentAt, e.messageSentAt, e.repliedAt,
      e.editedMessage != null ? e.editedMessage : e.result && e.result.message.full,
    ]);
  }
  const blob = new Blob([rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `outreach-log-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------- wire up ----------

document.addEventListener('DOMContentLoaded', async () => {
  $('#extId').textContent = chrome.runtime.id;
  await load();
  showProvider();
  $('#provider').addEventListener('change', showProvider);
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $$('[data-path]').forEach((el) => {
    el.addEventListener('input', markDirty);
    el.addEventListener('change', markDirty);
  });
  $('#save').addEventListener('click', save);
  $('#test').addEventListener('click', testConnection);
  $('#reset').addEventListener('click', async () => {
    if (!confirm('Reset all settings (including your pasted background) to the defaults?')) return;
    settings = mergeSettings({}, DEFAULT_SETTINGS);
    fillForm();
    showProvider();
    await chrome.storage.local.set({ settings });
    $('#saveState').textContent = 'Reset to defaults';
  });
  $('#onlyDue').addEventListener('change', renderLog);
  $('#exportCsv').addEventListener('click', exportCsv);
  document.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 's') {
      ev.preventDefault();
      save();
    }
  });
  window.addEventListener('beforeunload', (ev) => {
    if (dirty) ev.preventDefault();
  });
  const start = location.hash.slice(1);
  if (start) showTab(start);
});
