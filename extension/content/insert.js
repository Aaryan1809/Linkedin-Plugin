// Puts a draft into LinkedIn's message box or connection-note box.
// It never clicks Send: you always review and send the message yourself.

(() => {
  const O = (window.__outreach = window.__outreach || {});

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  }

  function findMessageBox(recipientName) {
    const boxes = [
      ...document.querySelectorAll(
        '.msg-form__contenteditable[contenteditable="true"], [role="textbox"][contenteditable="true"][aria-label*="message" i], div[contenteditable="true"][aria-label*="Write a message" i]',
      ),
    ].filter(isVisible);
    if (!boxes.length) return null;
    const first = String(recipientName || '').split(/\s+/)[0].toLowerCase();
    if (first) {
      const match = boxes.find((b) => {
        const convo = b.closest('.msg-overlay-conversation-bubble, .msg-convo-wrapper, [class*="conversation"], aside, section');
        return convo && convo.innerText.toLowerCase().includes(first);
      });
      if (match) return match;
    }
    return boxes[boxes.length - 1];
  }

  function findNoteBox() {
    const boxes = [
      ...document.querySelectorAll('textarea#custom-message, textarea[name="message"], [role="dialog"] textarea'),
    ].filter(isVisible);
    return boxes[boxes.length - 1] || null;
  }

  function selectAllIn(el) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function normalized(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  O.insertMessage = function insertMessage(text, recipientName) {
    const box = findMessageBox(recipientName);
    if (!box) {
      return { ok: false, reason: 'Open the chat first: click "Message" on their profile, then press Insert again.' };
    }
    box.focus();
    selectAllIn(box);

    // 1) Paste event: rich editors handle this and keep line breaks.
    try {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    } catch {
      /* fall through */
    }
    const probe = normalized(text).slice(0, 40);
    const rect = () => (box.closest('.msg-overlay-conversation-bubble, .msg-convo-wrapper, form') || box).getBoundingClientRect();
    if (normalized(box.innerText).includes(probe)) return { ok: true, rect: rect() };

    // 2) Type it in line by line.
    box.focus();
    selectAllIn(box);
    document.execCommand('delete');
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      if (line) document.execCommand('insertText', false, line);
      if (i < lines.length - 1) document.execCommand('insertParagraph');
    });
    box.dispatchEvent(new Event('input', { bubbles: true }));
    if (normalized(box.innerText).includes(probe)) return { ok: true, rect: rect() };
    return { ok: false, reason: 'LinkedIn did not accept the text. Use Copy and paste it with Ctrl+V.' };
  };

  O.insertNote = function insertNote(text) {
    const box = findNoteBox();
    if (!box) {
      return { ok: false, reason: 'Open the invite first: click "Connect", then "Add a note", then press Insert again.' };
    }
    if (box.maxLength > 0 && text.length > box.maxLength) {
      return { ok: false, reason: `The note is ${text.length} characters but LinkedIn allows ${box.maxLength}. Shorten it first.` };
    }
    box.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, rect: (box.closest('[role="dialog"]') || box).getBoundingClientRect() };
  };

  O.copyText = async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    }
  };
})();
