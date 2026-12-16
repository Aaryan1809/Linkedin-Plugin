// End-to-end test: loads the real extension into Chromium, registers the real helper
// (with a fake `claude`), opens a fake LinkedIn profile and runs the whole flow.
// Linux only (uses a shell launcher). Run: npm run test:e2e
// Set SCREENSHOT_DIR to save screenshots.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EXT = path.join(ROOT, 'extension');
const EXPECTED_ID = 'ckchcmpbhicajknjemnkiifjplggkpmo';
const HOST_NAME = 'com.aaryan.linkedin_outreach';
const SHOTS = process.env.SCREENSHOT_DIR || '';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outreach-e2e-'));
const userDataDir = path.join(tmp, 'profile');
fs.mkdirSync(path.join(userDataDir, 'NativeMessagingHosts'), { recursive: true });

// Launcher for the helper, pointing it at the fake claude. The first answer is a bad
// draft, so the auto-fix (repair) path runs too.
const launcher = path.join(tmp, 'host.sh');
fs.writeFileSync(
  launcher,
  `#!/bin/sh\nexport CLAUDE_PATH="${path.join(ROOT, 'tests/fixtures/mock-claude.mjs')}"\nexport MOCK_ANSWER_FILE="${path.join(ROOT, 'tests/fixtures/mock-answer-bad.json')}"\n${process.env.PROMPT_DUMP ? `export MOCK_INPUT_FILE="${process.env.PROMPT_DUMP}"\n` : ''}exec "${process.execPath}" "${path.join(ROOT, 'helper/host.js')}" "$@"\n`,
);
fs.chmodSync(launcher, 0o755);
fs.writeFileSync(
  path.join(userDataDir, 'NativeMessagingHosts', `${HOST_NAME}.json`),
  JSON.stringify({ name: HOST_NAME, description: 'test', path: launcher, type: 'stdio', allowed_origins: [`chrome-extension://${EXPECTED_ID}/`] }),
);

const fixture = fs.readFileSync(path.join(ROOT, 'tests/fixtures/linkedin-profile.html'), 'utf8');

const context = await chromium.launchPersistentContext(userDataDir, {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: SHOTS ? 2 : 1,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});

const step = (s) => console.log(`- ${s}`);
try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker');
  const extId = new URL(worker.url()).host;
  assert.equal(extId, EXPECTED_ID, 'extension ID must match the one the installer registers');
  step(`extension loaded with the expected ID ${extId}`);
  // This test uses the fake `claude`, so select that provider (the real default is free Ollama).
  await worker.evaluate(() => chrome.storage.local.set({ settings: { engine: { provider: 'claude' } } }));

  // The first install opens the Settings page; close it for now.
  await new Promise((r) => setTimeout(r, 500));
  for (const p of context.pages()) if (p.url().startsWith('chrome-extension://')) await p.close();

  await context.route('https://www.linkedin.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fixture }),
  );
  const page = await context.newPage();
  await page.goto('https://www.linkedin.com/in/riya-mehta/');

  // Launcher button appears on profile pages.
  await page.locator('#outreach-assistant-root .launcher').click();
  await page.locator('#outreach-assistant-root .analyze').waitFor();
  step('panel opens with "Analyze profile"');
  assert.match(await page.locator('#outreach-assistant-root .person .name').innerText(), /Riya Mehta/);

  await page.locator('#outreach-assistant-root .analyze').click();
  await page.locator('#outreach-assistant-root textarea.msg').waitFor({ timeout: 60000 });
  step('analysis finished');

  const message = await page.locator('#outreach-assistant-root textarea.msg').inputValue();
  assert.match(message, /^Hi Riya,/);
  assert.ok(message.endsWith('Best regards,\nAaryan Soni\nBCA, CHARUSAT University\naaryansoni.vercel.app | github.com/Aaryan1809'), message);
  assert.equal((message.match(/Best regards/g) || []).length, 1, 'only one signature');
  const note = await page.locator('#outreach-assistant-root textarea.note').inputValue();
  assert.ok(note.length <= 200, `note too long: ${note.length}`);
  assert.ok(note.endsWith('Best regards,\nAaryan Soni'));
  const checks = await page.locator('#outreach-assistant-root .checks summary').innerText();
  assert.match(checks, /all passed/);
  assert.match(checks, /auto-fixed once/, 'the bad first draft must have been repaired');
  step('message + note have the signature, pass all checks, bad first draft was auto-fixed');

  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'panel.png') });

  // Insert into the chat box.
  await page.click('#msgBtn');
  await page.locator('#outreach-assistant-root .insert-msg').click();
  const chatText = await page.locator('.msg-form__contenteditable').innerText();
  assert.match(chatText, /Hi Riya,/);
  assert.match(chatText, /Aaryan Soni/);
  step('Insert into chat put the message into the chat box (not sent)');

  // Insert the connection note.
  await page.click('#connectBtn');
  await page.locator('#outreach-assistant-root .insert-note').click();
  const noteValue = await page.locator('#custom-message').inputValue();
  assert.equal(noteValue, note);
  step('Insert put the note into the invite box');

  // Track status.
  await page.locator('#outreach-assistant-root .mark[data-status="note_sent"]').click();
  await page.locator('#outreach-assistant-root .badge.s-note_sent').waitFor();
  step('status saved');

  // Reload: the analysis is remembered.
  await page.reload();
  await page.locator('#outreach-assistant-root .launcher').click();
  await page.locator('#outreach-assistant-root textarea.msg').waitFor();
  step('analysis is remembered after reload');

  const options = await context.newPage();
  await options.goto(`chrome-extension://${EXPECTED_ID}/options/options.html`);
  await options.click('#test');
  await options.locator('#testResult.good').waitFor({ timeout: 20000 });
  assert.match(await options.locator('#testDetails').innerText(), /9\.9\.9/);
  step('Settings > Test connection reports Connected');
  if (SHOTS) await options.screenshot({ path: path.join(SHOTS, 'settings.png') });

  await options.click('button[data-tab="log"]');
  await options.locator('#logBody tr').first().waitFor();
  assert.match(await options.locator('#logBody').innerText(), /Riya Mehta/);
  step('Outreach log lists the profile');

  console.log('\nE2E PASSED');
} catch (err) {
  console.error('\nE2E FAILED:', err);
  process.exitCode = 1;
} finally {
  await context.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
