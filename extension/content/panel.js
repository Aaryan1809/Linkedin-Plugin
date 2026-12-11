// The Outreach panel shown on LinkedIn profile pages. It lives in a Shadow DOM, so
// LinkedIn's styles cannot break it and its styles cannot break LinkedIn.

(() => {
  if (window.__outreachPanelLoaded) return;
  window.__outreachPanelLoaded = true;
  const O = window.__outreach;

  const STATUS_LABELS = {
    drafted: 'Draft ready',
    note_sent: 'Connection request sent',
    message_sent: 'Message sent',
    replied: 'They replied',
  };
  const MODE_LABELS = { internship: 'Internship mode', germany: 'Germany mode', general: 'Networking mode' };

  let dockLeft = localStorage.getItem('outreach-dock') === 'left';
  function setDock(left) {
    dockLeft = left;
    localStorage.setItem('outreach-dock', left ? 'left' : 'right');
    panel.classList.toggle('left', dockLeft);
  }
  function overlapsPanel(rect) {
    if (!rect) return false;
    const p = panel.getBoundingClientRect();
    return rect.left < p.right && rect.right > p.left && rect.top < p.bottom && rect.bottom > p.top;
  }

  const state = {
    open: false,
    url: null,
    preview: null,
    entry: null,
    mode: 'internship',
    loading: false,
    startedAt: 0,
    error: null,
  };

  // ---------- DOM setup ----------

  const host = document.createElement('div');
  host.id = 'outreach-assistant-root';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>${CSS()}</style>
    <button class="launcher" part="launcher" title="Outreach Assistant">
      <span class="dot"></span> Outreach
    </button>
    <aside class="panel" aria-label="Outreach Assistant"></aside>
    <div class="toast" role="status"></div>`;
  const launcher = shadow.querySelector('.launcher');
  const panel = shadow.querySelector('.panel');
  const toastEl = shadow.querySelector('.toast');
  document.documentElement.appendChild(host);

  launcher.addEventListener('click', () => openPanel());

  // ---------- helpers ----------

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function timeAgo(iso) {
    if (!iso) return '';
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} days ago`;
  }

  let toastTimer;
  function toast(text, kind = 'ok') {
    toastEl.textContent = text;
    toastEl.className = `toast show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.className = 'toast'), 3500);
  }

  async function send(type, payload = {}) {
    try {
      const res = await chrome.runtime.sendMessage({ type, ...payload });
      if (!res) throw new Error('No answer from the extension.');
      if (!res.ok) {
        const err = new Error(res.error.message);
        err.code = res.error.code;
        err.help = res.error.help;
        throw err;
      }
      return res.data;
    } catch (err) {
      if (/context invalidated|Receiving end does not exist/i.test(err.message || '')) {
        const e = new Error('The extension was updated or reloaded. Refresh this LinkedIn page (F5).');
        e.code = 'reload_page';
        throw e;
      }
      throw err;
    }
  }

  function wordsBeforeSignature(text, signature) {
    let t = String(text || '');
    if (signature && t.trimEnd().endsWith(signature.trim())) t = t.trimEnd().slice(0, -signature.trim().length);
    const lines = t.trim().split('\n');
    if (lines.length > 1 && /^(hi|hello|hey)\b/i.test(lines[0])) lines.shift();
    const words = lines.join(' ').trim();
    return words ? words.split(/\s+/).length : 0;
  }

  // ---------- open / close / navigation ----------

  async function openPanel() {
    state.open = true;
    await loadForCurrentPage();
  }

  function closePanel() {
    state.open = false;
    render();
  }

  async function loadForCurrentPage() {
    state.url = O.isProfilePage() ? O.profileUrl() : null;
    state.preview = state.url ? O.quickInfo() : null;
    state.error = null;
    state.entry = null;
    render();
    if (!state.url) return;
    try {
      const [entry, mode] = await Promise.all([send('getEntry', { url: state.url }), send('getMode')]);
      state.entry = entry;
      state.mode = mode.mode;
    } catch (err) {
      state.error = err;
    }
    render();
  }

  let lastPath = location.pathname;
  setInterval(() => {
    if (location.pathname !== lastPath) {
      const oldUrl = O.profileUrl(lastPath ? `https://www.linkedin.com${lastPath}` : '');
      lastPath = location.pathname;
      const newUrl = O.isProfilePage() ? O.profileUrl() : null;
      if (newUrl !== oldUrl && !state.loading) {
        if (state.open) loadForCurrentPage();
        else render();
      }
    }
  }, 800);

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'togglePanel') {
      if (state.open) closePanel();
      else openPanel();
    }
  });

  // ---------- actions ----------

  let tick;
  async function analyze({ instruction, previousMessage } = {}) {
    if (state.loading) return;
    state.loading = true;
    state.error = null;
    state.startedAt = Date.now();
    render();
    tick = setInterval(() => {
      const el = panel.querySelector('.elapsed');
      if (el) el.textContent = `${Math.round((Date.now() - state.startedAt) / 1000)}s`;
    }, 1000);
    try {
      const profile = await O.extractProfile();
      if (!profile.name && !profile.sections.length && !profile.fullText) {
        throw new Error('Could not read this page. Wait until the profile has loaded, then try again.');
      }
      state.entry = await send('analyze', { profile, instruction, previousMessage });
      toast('Draft ready. Read it once before sending.');
    } catch (err) {
      state.error = err;
    } finally {
      clearInterval(tick);
      state.loading = false;
      render();
    }
  }

  async function setStatus(status) {
    if (!state.entry) return;
    state.entry = await send('setStatus', { key: state.entry.key, status });
    render();
    toast(`Saved: ${STATUS_LABELS[status]}`);
  }

  function currentMessage() {
    const ta = panel.querySelector('textarea.msg');
    return ta ? ta.value : '';
  }

  function currentNote() {
    const ta = panel.querySelector('textarea.note');
    return ta ? ta.value : '';
  }

  // ---------- rendering ----------

  function render() {
    const onProfile = O.isProfilePage();
    launcher.style.display = !state.open && onProfile ? 'flex' : 'none';
    panel.classList.toggle('open', state.open);
    panel.classList.toggle('left', dockLeft);
    if (!state.open) {
      panel.innerHTML = '';
      return;
    }
    panel.innerHTML = `
      <header>
        <div class="title">Outreach Assistant <span class="mode">${esc(MODE_LABELS[state.mode] || '')}</span></div>
        <span>
          <button class="icon dock" title="Move panel to the other side">&#8644;</button>
          <button class="icon close" title="Close">&times;</button>
        </span>
      </header>
      <div class="body">${bodyHtml()}</div>
      <footer>
        <button class="link settings">Settings &amp; outreach log</button>
        <span class="muted">Never sends anything by itself</span>
      </footer>`;
    bind();
  }

  function errorHtml(err) {
    return `<div class="error">
      <strong>${esc(err.message || 'Something went wrong.')}</strong>
      ${err.help && err.help !== err.message ? `<p>${esc(err.help)}</p>` : ''}
      ${err.code === 'host_not_installed' || err.code === 'host_forbidden' || err.code === 'host_crashed'
        ? '<p>Open <b>Settings</b> and click <b>Test connection</b> for details.</p>'
        : ''}
    </div>`;
  }

  function bodyHtml() {
    if (!state.url) {
      return `<div class="empty">
        <p>Open someone's LinkedIn profile (a page like <code>linkedin.com/in/name</code>) and this panel will help you write to them.</p>
      </div>`;
    }
    const p = state.preview || {};
    const e = state.entry;
    let html = `<div class="person">
      <div class="name">${esc((e && e.name) || p.name || 'This profile')}
        ${p.degree ? `<span class="badge">${esc(p.degree)}</span>` : ''}
      </div>
      <div class="headline">${esc((e && e.headline) || p.headline || '')}</div>
    </div>`;

    if (state.error) html += errorHtml(state.error);

    if (state.loading) {
      return `${html}<div class="loading">
        <div class="spinner"></div>
        <div>Claude is reading the profile and writing your message... <span class="elapsed">0s</span></div>
        <div class="muted">Usually 15 to 60 seconds.</div>
      </div>`;
    }

    if (!e) {
      return `${html}<div class="start">
        <p>Claude will read this profile, find the best reason to reach out, and write one message for you.</p>
        <button class="primary analyze">Analyze profile</button>
      </div>`;
    }

    const r = e.result;
    const msgText = e.editedMessage != null ? e.editedMessage : r.message.full;
    const noteText = r.note ? (e.editedNote != null ? e.editedNote : r.note.full) : '';
    const failed = r.checks.filter((c) => !c.ok);

    html += `<div class="meta">
      <span class="badge type">${esc(r.recipientTypeLabel)}</span>
      ${r.angleLabel ? `<span class="badge angle">${esc(r.angleLabel)}</span>` : ''}
      <span class="badge status s-${esc(e.status)}">${esc(STATUS_LABELS[e.status] || e.status)}</span>
      <span class="muted">Analyzed ${esc(timeAgo(e.analyzedAt))}</span>
    </div>`;

    html += `<section><h3>Who they are</h3><p>${esc(r.summary)}</p></section>`;

    if (r.hooks.length) {
      html += `<section><h3>Why reach out</h3><ol class="hooks">${r.hooks
        .map((h) => `<li><b>${esc(h.title)}</b>${h.evidence ? `<div class="evidence">"${esc(h.evidence)}"</div>` : ''}${h.why ? `<div class="why">${esc(h.why)}</div>` : ''}</li>`)
        .join('')}</ol>${r.approach ? `<p class="approach"><b>Approach:</b> ${esc(r.approach)}</p>` : ''}</section>`;
    }

    if (r.note) {
      html += `<section class="draft">
        <h3>Step 1: connection request note</h3>
        <p class="muted">You are not connected yet. Click <b>Connect</b> &rarr; <b>Add a note</b>, then Insert. Send the full message after they accept.</p>
        <textarea class="note" rows="7" spellcheck="true">${esc(noteText)}</textarea>
        <div class="row">
          <span class="counter note-counter"></span>
          <span class="spacer"></span>
          <button class="secondary copy-note">Copy</button>
          <button class="primary insert-note">Insert</button>
        </div>
        <button class="link mark" data-status="note_sent">I sent the request</button>
      </section>`;
    }

    html += `<section class="draft">
      <h3>${r.note ? 'Step 2: message (after they accept)' : 'Your message'}</h3>
      <textarea class="msg" rows="13" spellcheck="true">${esc(msgText)}</textarea>
      <div class="row">
        <span class="counter msg-counter"></span>
        <span class="spacer"></span>
        <button class="secondary copy-msg">Copy</button>
        <button class="primary insert-msg">Insert into chat</button>
      </div>
      <button class="link mark" data-status="message_sent">I sent the message</button>
      ${e.status === 'message_sent' || e.status === 'note_sent' ? '<button class="link mark" data-status="replied">They replied</button>' : ''}
    </section>`;

    if (r.followUpTip) html += `<section class="tip"><h3>If they reply</h3><p>${esc(r.followUpTip)}</p></section>`;

    html += `<details class="checks" ${failed.length ? 'open' : ''}>
      <summary>Quality check: ${failed.length ? `${failed.length} warning${failed.length > 1 ? 's' : ''}` : 'all passed'}${r.repaired ? ' (auto-fixed once)' : ''}</summary>
      <ul>${r.checks.map((c) => `<li class="${c.ok ? 'ok' : c.level}">${c.ok ? '&#10003;' : '!'} ${esc(c.label)}</li>`).join('')}</ul>
    </details>`;

    html += `<section class="regen">
      <h3>Not quite right?</h3>
      <input class="instruction" type="text" placeholder="Optional: e.g. shorter, more casual, focus on their CTF post" />
      <div class="row"><span class="spacer"></span><button class="secondary regenerate">Write a new version</button></div>
    </section>`;

    return html;
  }

  function updateCounters() {
    const r = state.entry && state.entry.result;
    const sig = r ? r.message.full.slice(r.message.body.length).trim() : '';
    const msgCounter = panel.querySelector('.msg-counter');
    if (msgCounter) {
      const w = wordsBeforeSignature(currentMessage(), sig);
      msgCounter.textContent = `${w} words`;
      msgCounter.classList.toggle('bad', w < 45 || w > 140);
    }
    const noteCounter = panel.querySelector('.note-counter');
    if (noteCounter && state.entry && state.entry.result.note) {
      const len = currentNote().length;
      const limit = state.entry.result.note.limit;
      noteCounter.textContent = `${len} / ${limit} characters`;
      noteCounter.classList.toggle('bad', len > limit);
    }
  }

  function bind() {
    const on = (sel, fn) => {
      const el = panel.querySelector(sel);
      if (el) el.addEventListener('click', fn);
    };
    on('.close', closePanel);
    on('.dock', () => setDock(!dockLeft));
    on('.settings', () => send('openOptions').catch((err) => toast(err.message, 'bad')));
    on('.analyze', () => analyze());
    on('.regenerate', () => {
      const instruction = panel.querySelector('.instruction').value.trim();
      analyze({ instruction, previousMessage: state.entry && state.entry.result.message.body });
    });
    on('.copy-msg', async () => toast((await O.copyText(currentMessage())) ? 'Message copied' : 'Copy failed', 'ok'));
    on('.copy-note', async () => toast((await O.copyText(currentNote())) ? 'Note copied' : 'Copy failed', 'ok'));
    on('.insert-msg', () => {
      const res = O.insertMessage(currentMessage(), state.entry && state.entry.name);
      if (res.ok && overlapsPanel(res.rect)) setDock(!dockLeft); // get out of the chat box's way
      toast(res.ok ? 'Inserted. Review it, then press Send yourself.' : res.reason, res.ok ? 'ok' : 'bad');
    });
    on('.insert-note', () => {
      const res = O.insertNote(currentNote());
      if (res.ok && overlapsPanel(res.rect)) setDock(!dockLeft);
      toast(res.ok ? 'Inserted. Review it, then press Send yourself.' : res.reason, res.ok ? 'ok' : 'bad');
    });
    panel.querySelectorAll('.mark').forEach((b) =>
      b.addEventListener('click', () => setStatus(b.dataset.status).catch((err) => toast(err.message, 'bad'))),
    );
    const msg = panel.querySelector('textarea.msg');
    if (msg) {
      msg.addEventListener('input', updateCounters);
      msg.addEventListener('change', () => send('saveEdits', { key: state.entry.key, editedMessage: msg.value }).catch(() => {}));
    }
    const note = panel.querySelector('textarea.note');
    if (note) {
      note.addEventListener('input', updateCounters);
      note.addEventListener('change', () => send('saveEdits', { key: state.entry.key, editedNote: note.value }).catch(() => {}));
    }
    const instr = panel.querySelector('.instruction');
    if (instr) instr.addEventListener('keydown', (ev) => {
      ev.stopPropagation(); // keep LinkedIn's keyboard shortcuts out of the way
      if (ev.key === 'Enter') panel.querySelector('.regenerate').click();
    });
    panel.querySelectorAll('textarea').forEach((t) => t.addEventListener('keydown', (ev) => ev.stopPropagation()));
    updateCounters();
  }

  render();

  // ---------- styles ----------

  function CSS() {
    return `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; }
    .launcher {
      position: fixed; right: 18px; bottom: 90px; z-index: 2147483000; display: none; align-items: center; gap: 8px;
      background: #0f766e; color: #fff; border: 0; border-radius: 999px; padding: 10px 16px; font-size: 14px; font-weight: 600;
      box-shadow: 0 6px 18px rgba(0,0,0,.25); cursor: pointer;
    }
    .launcher:hover { background: #115e59; }
    .launcher .dot { width: 8px; height: 8px; border-radius: 50%; background: #5eead4; }
    .panel {
      position: fixed; top: 60px; right: 12px; width: 410px; max-width: calc(100vw - 24px); height: calc(100vh - 72px);
      z-index: 2147483001; background: #fff; color: #1f2937; border: 1px solid #d1d5db; border-radius: 12px;
      box-shadow: 0 12px 40px rgba(0,0,0,.22); display: none; flex-direction: column; overflow: hidden; font-size: 14px; line-height: 1.45;
    }
    .panel.open { display: flex; }
    .panel.left { right: auto; left: 12px; }
    header { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; background: #0f766e; color: #fff; }
    header .title { font-weight: 700; font-size: 15px; }
    header .mode { font-weight: 500; font-size: 12px; opacity: .85; margin-left: 6px; background: rgba(255,255,255,.15); padding: 2px 8px; border-radius: 999px; }
    .icon { background: transparent; border: 0; color: inherit; font-size: 22px; cursor: pointer; line-height: 1; }
    .body { flex: 1; overflow-y: auto; padding: 14px; }
    footer { display: flex; justify-content: space-between; align-items: center; padding: 8px 14px; border-top: 1px solid #e5e7eb; background: #f9fafb; }
    .person .name { font-size: 17px; font-weight: 700; }
    .person .headline { color: #4b5563; font-size: 13px; margin-top: 2px; }
    .meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 10px 0 4px; }
    .badge { display: inline-block; font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #e5e7eb; color: #374151; vertical-align: middle; }
    .badge.type { background: #ccfbf1; color: #115e59; }
    .badge.angle { background: #ede9fe; color: #5b21b6; }
    .badge.s-message_sent, .badge.s-note_sent { background: #dbeafe; color: #1e40af; }
    .badge.s-replied { background: #dcfce7; color: #166534; }
    section { margin-top: 14px; }
    h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #6b7280; margin: 0 0 6px; }
    p { margin: 0 0 6px; }
    .hooks { margin: 0; padding-left: 18px; }
    .hooks li { margin-bottom: 8px; }
    .evidence { color: #374151; font-style: italic; font-size: 13px; }
    .why { color: #0f766e; font-size: 13px; }
    .approach { font-size: 13px; color: #374151; margin-top: 6px; }
    textarea, input[type=text] {
      width: 100%; border: 1px solid #d1d5db; border-radius: 8px; padding: 10px; font-size: 14px; line-height: 1.5; color: #111827; background: #fff; resize: vertical;
    }
    textarea:focus, input:focus { outline: 2px solid #14b8a6; border-color: transparent; }
    .row { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
    .spacer { flex: 1; }
    .counter { font-size: 12px; color: #6b7280; }
    .counter.bad { color: #b91c1c; font-weight: 700; }
    button.primary, button.secondary { border-radius: 999px; padding: 7px 14px; font-size: 13px; font-weight: 600; cursor: pointer; border: 1px solid #0f766e; }
    button.primary { background: #0f766e; color: #fff; }
    button.primary:hover { background: #115e59; }
    button.secondary { background: #fff; color: #0f766e; }
    button.secondary:hover { background: #f0fdfa; }
    button.link { background: none; border: 0; color: #0f766e; font-size: 13px; cursor: pointer; padding: 4px 0; margin-right: 12px; text-decoration: underline; }
    .start { margin-top: 16px; }
    .start .primary { width: 100%; padding: 11px; font-size: 15px; margin-top: 8px; }
    .loading { margin-top: 24px; text-align: center; color: #374151; }
    .spinner { width: 28px; height: 28px; margin: 0 auto 10px; border: 3px solid #ccfbf1; border-top-color: #0f766e; border-radius: 50%; animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .muted { color: #6b7280; font-size: 12px; }
    .error { margin-top: 12px; background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; border-radius: 8px; padding: 10px; font-size: 13px; }
    .error p { margin: 6px 0 0; }
    .tip { background: #f0fdfa; border-radius: 8px; padding: 10px; }
    .checks { margin-top: 14px; font-size: 13px; }
    .checks summary { cursor: pointer; color: #374151; font-weight: 600; }
    .checks ul { list-style: none; padding: 0; margin: 6px 0 0; }
    .checks li.ok { color: #166534; }
    .checks li.warn { color: #92400e; }
    .checks li.error { color: #b91c1c; }
    .empty { color: #374151; }
    code { background: #f3f4f6; padding: 1px 4px; border-radius: 4px; font-family: Consolas, monospace; font-size: 12px; }
    .toast {
      position: fixed; right: 24px; bottom: 24px; z-index: 2147483002; max-width: 360px; padding: 10px 14px; border-radius: 8px;
      background: #111827; color: #fff; font-size: 13px; opacity: 0; transform: translateY(10px); transition: all .2s; pointer-events: none;
    }
    .toast.show { opacity: 1; transform: translateY(0); }
    .toast.bad { background: #991b1b; }
    `;
  }
})();
