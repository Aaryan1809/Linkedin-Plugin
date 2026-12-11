# Outreach Assistant for LinkedIn

A Brave / Chrome extension that reads the LinkedIn profile you are looking at, finds the best reason to reach out, and writes **one** personal, professional message, using **your own Claude Code login** (your Claude Pro plan). No API key and no extra cost.

It **never sends anything by itself**. You click Insert (or Copy), read the message, and press Send yourself. This keeps your LinkedIn account safe, because LinkedIn bans automated messaging.

## What you get on every profile

- **Who they are:** a 3 to 4 line summary.
- **Why reach out:** the top 1 to 3 hooks (a post, project, CTF, certification, shared college, Gujarat connection, hiring post...), each with the evidence from their profile.
- **One message:** specific opening, one short line about you, one easy question, signed:
  ```
  Best regards,
  Aaryan Soni
  BCA, CHARUSAT University
  aaryansoni.vercel.app | github.com/Aaryan1809
  ```
- **A connection note** (max 200 characters) when you are not connected yet. Send the full message after they accept.
- **Quality check:** length, one question, no cliches ("I came across your profile", "passionate about"...), no placeholders. A failing draft is automatically rewritten once.
- **If they reply:** a tip for continuing the conversation.
- **Outreach log:** who you wrote to, when, who replied, follow-ups due after 6 days, CSV export.
- **Modes:** Internship (default), Germany / master's, General networking.

## How it connects to Claude Code

```
LinkedIn profile ──> Brave extension ──(native messaging)──> helper\host.js ──> claude -p (your login)
                            ^                                                         |
                            └─────────────────── summary + draft <────────────────────┘
```

- **The helper** (`helper\host.js`) is a small Node.js program. Brave starts it only when you click Analyze and closes it afterwards. It opens no network port and keeps nothing running in the background.
- Brave can only start helpers registered in the Windows registry, and only for the extension ID listed in the helper's manifest (`ckchcmpbhicajknjemnkiifjplggkpmo`). `helper\install.bat` sets that up for your Windows user only.
- **Claude runs with every tool turned off** (`--tools ""`, no MCP servers, no slash commands, no saved session). LinkedIn profiles can contain hidden instructions aimed at AI tools ("prompt injection"). With no tools, Claude can only write text: it can never run commands or read your files.
- Each analysis uses a small part of your Claude plan's usage limits, the same limits as your normal Claude Code use. Sonnet is the default model; you can change it in Settings.

## Setup on Windows 11 + Brave (one time, about 5 minutes)

### 1. Check Claude Code and Node.js
Open **CMD** and run:
```bat
claude --version
```
```bat
node -v
```
- If `node` is not found (or is older than v18), install Node.js LTS, then close and reopen CMD:
  ```bat
  winget install OpenJS.NodeJS.LTS
  ```
- Make sure Claude Code is logged in: run `claude` once. If it asks you to log in, use `/login` with your Claude account.

### 2. Get the project onto your PC
```bat
git clone https://github.com/Aaryan1809/Linkedin-Plugin.git
```
Then switch to the branch that has the code (until it is merged into `main`):
```bat
cd Linkedin-Plugin
```
```bat
git checkout claude/tender-cray-affcb9
```
Keep this folder where it is: the helper is registered at this location. If you move it, run `install.bat` again.

### 3. Install the helper
Double-click **`helper\install.bat`**. It:
1. finds `node.exe` and your `claude` (the `.exe` or `.cmd`),
2. writes `helper\config.json`, `helper\host.bat` and the manifest `helper\com.aaryan.linkedin_outreach.json`,
3. registers the helper for Brave (plus Chrome and Edge, which is harmless if they are not installed) under `HKEY_CURRENT_USER`,
4. runs a self-test.

It should end with `OK: the helper is ready.`

To also check that Claude really answers (uses a tiny bit of your plan), run this in CMD from the project folder:
```bat
node helper\host.js --self-test --live
```

### 4. Load the extension in Brave
1. Open `brave://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and select the **`extension`** folder inside the project
4. Check that the ID shown is **`ckchcmpbhicajknjemnkiifjplggkpmo`**
5. Pin it: click the puzzle icon in the toolbar, then the pin next to "Outreach Assistant for LinkedIn"

### 5. Restart Brave and test
1. Fully close Brave (every window), then open it again, so it picks up the new helper.
2. The Settings page opens on first install. Otherwise click the extension icon on any non-LinkedIn page.
3. **1. Connection** tab: click **Test connection**. It should say *Connected*.
4. **2. About me** tab: paste your resume text (open the PDF, Ctrl+A, Ctrl+C, then paste). Leave out your phone number and email. Click **Save settings**.

### 6. Use it
1. Open someone's profile on LinkedIn (`linkedin.com/in/...`).
2. Click the green **Outreach** button (bottom right) or the extension icon.
3. Click **Analyze profile** and wait 15 to 60 seconds.
4. Read the draft and edit it if you want.
5. If you are not connected: click **Connect**, then **Add a note** on LinkedIn, then **Insert** in the panel, then Send yourself.
6. If you are connected: click **Message** on LinkedIn, then **Insert into chat**, then Send yourself.
7. Click **I sent the message** so the outreach log can remind you to follow up.
8. Not happy with the draft? Type what to change ("shorter", "focus on their CTF post") and click **Write a new version**.

The `⇄` button moves the panel to the other side of the screen if it covers the chat box.

## Troubleshooting

| What you see | What to do |
|---|---|
| "The helper is not installed" | Run `helper\install.bat`, then fully restart Brave (close every window). |
| "installed for a different extension ID" | The ID on `brave://extensions` must be `ckchcmpbhicajknjemnkiifjplggkpmo`. Make sure you loaded the `extension` folder from this project (its `manifest.json` fixes the ID), then run `install.bat` again. |
| "The helper stopped unexpectedly" | Run `node helper\host.js --self-test` in CMD and read the error. Usually Node.js is missing or the project folder moved. |
| "Claude Code is not logged in" | Open CMD, run `claude`, log in with `/login`. |
| "usage limit is reached" | Your Claude plan limit is used up for now. Wait for it to reset, or switch to Haiku in Settings. |
| "Refresh this LinkedIn page" | The extension was reloaded. Press F5 on the LinkedIn tab. |
| Insert does nothing | Open the chat (or the "Add a note" box) first. If LinkedIn still refuses, use **Copy** and Ctrl+V. |
| Something else | The helper log is at `%TEMP%\linkedin-outreach-helper\helper.log` (it records errors, never your messages). |

To remove everything: double-click `helper\uninstall.bat`, then remove the extension in `brave://extensions`.

## Privacy

- The page is read **only when you click Analyze**, and only the profile you are viewing. Nothing is crawled in the background.
- Your settings, resume text and outreach log are stored only in Brave's local extension storage on your PC.
- The profile text and your settings go only to Claude, through your own Claude Code login.
- Claude is told to use only facts from your settings: it never invents skills, certificates or experience for you.

## Development

Plain JavaScript, no build step and no dependencies.

```
extension/            the Brave/Chrome extension (Manifest V3)
  background.js       service worker: calls the helper, checks drafts, keeps the log
  lib/prompt.js       the prompt, answer parsing and quality checks
  lib/defaults.js     default settings (name, signature, goals, target universities)
  content/extract.js  reads the LinkedIn profile
  content/insert.js   puts drafts into LinkedIn's message / note boxes (never sends)
  content/panel.js    the panel UI
  options/            Settings page and outreach log
helper/
  host.js             native messaging host: runs `claude -p` with no tools
  lib/claude.js       finds and runs Claude Code (.exe or .cmd), timeouts, errors
  install.bat/.ps1    Windows installer (registry + manifest)
  uninstall.bat/.ps1  removes it again
tests/
  unit/               node --test (prompt, checks, helper, native messaging)
  e2e/run.mjs         loads the extension in Chromium with a fake LinkedIn page and a fake claude
```

```bash
npm test
```
```bash
npm run test:e2e
```
