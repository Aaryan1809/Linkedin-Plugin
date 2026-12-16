# Outreach Assistant for LinkedIn

A Brave / Chrome extension that reads the LinkedIn profile you are looking at, finds the best reason to reach out, and writes **one** personal, professional message, using a **free AI model**: Ollama on your own PC, or a free API key (Groq, Google Gemini...). Claude Code still works if you have a Claude plan, but it is **no longer needed**.

It **never sends anything by itself**. You click Insert (or Copy), read the message, and press Send yourself. This keeps your LinkedIn account safe, because LinkedIn bans automated messaging.

## What you get on every profile

- **Who they are:** a 3 to 4 line summary.
- **Why reach out:** the top 1 to 3 hooks (a post, project, CTF, certification, shared college, Gujarat connection, hiring post...), each with the evidence from their profile.
- **One message, curiosity first:** it opens with an observation that shows you understood their work, asks one question they would enjoy answering and, when they are building something, offers one concrete way to help. It never pitches: no "I'm a final-year student looking for an internship" in a first message. Signed:
  ```
  Best regards,
  Aaryan Soni
  BCA, CHARUSAT University
  aaryansoni.vercel.app | github.com/Aaryan1809
  ```
- **A connection note** (max 200 characters) when you are not connected yet. Send the full message after they accept.
- **Quality check:** length, one question, no cliches or praise ("caught my attention", "would love to connect", "impressive"...), no job-search pitch, no self-introduction, no claimed expertise, no placeholders. A failing draft is automatically rewritten once.
- **Variety:** your recent openings are passed along, so messages to different people don't sound the same.
- **If they reply:** a tip for continuing the conversation, and when it becomes natural to bring up the internship.
- **Outreach log:** who you wrote to, when, who replied, follow-ups due after 6 days, CSV export.
- **Modes:** Internship (default), Germany / master's, General networking.

## How it connects to the AI model

```
LinkedIn profile ──> Brave extension ──(native messaging)──> helper\host.js ──┬─> Ollama on your PC (free, offline)
                            ^                                                  ├─> free API key: Groq / Gemini / OpenRouter
                            └────────────── summary + draft <──────────────────┘─> Claude Code (optional, needs a plan)
```

- **The helper** (`helper\host.js`) is a small Node.js program. Brave starts it only when you click Analyze and closes it afterwards. It opens no port and keeps nothing running in the background.
- Brave can only start helpers registered in the Windows registry, and only for the extension ID listed in the helper's manifest (`ckchcmpbhicajknjemnkiifjplggkpmo`). `helper\install.bat` sets that up for your Windows user only.
- **The model gets no tools.** LinkedIn profiles can contain hidden instructions aimed at AI tools ("prompt injection"). All three providers are plain text-in/text-out calls, so a profile can only change what the model writes. For Claude Code the tools are explicitly turned off.
- Server addresses and your API key live only in `helper\config.json` (git-ignored), never in the browser.

### Pick a free provider

| Provider | Cost | Privacy | Quality | Good for |
|---|---|---|---|---|
| **Free API key** (default: Google Gemini; also Groq / OpenRouter) | free tier with daily limits | profile text goes to that company | best of the free options | slow or low-RAM PC |
| **Ollama** | free, unlimited | stays on your PC | good with `qwen2.5:7b`, better with `14b` | no account, works offline |
| **Claude Code** | needs a Claude plan | goes to Anthropic | best | if you ever subscribe again |

**Option A: a free Gemini API key (default)**
1. Create a key at https://aistudio.google.com/apikey (free tier, daily limits).
2. In CMD, from the project folder (the key is stored only in `helper\config.json`, which git ignores, so it never gets uploaded):
   ```bat
   node helper\host.js --set-key YOUR_KEY
   ```
3. In the extension's Settings pick **Free API key**, click **Save settings**, then **Test connection**.
4. Check it really answers: `node helper\host.js --self-test --live --provider openai`

The defaults are the Gemini endpoint `https://generativelanguage.googleapis.com/v1beta/openai` and model `gemini-2.5-flash`. Free-tier model names change over time; if you get "model not found", pick a current model from Google's list and set it in Settings (**Model name**) or in `helper\config.json`. Groq works too: `baseUrl` `https://api.groq.com/openai/v1`, model `llama-3.3-70b-versatile`. LM Studio on your own PC also works (`http://127.0.0.1:1234/v1`, no key).

**Never put your key in a file that is committed to GitHub.** If a key ever leaks, delete it in Google AI Studio and make a new one.

**Option B: Ollama (offline, no account)**
1. Install Ollama from https://ollama.com and start it.
2. In CMD: `ollama pull qwen2.5:7b` (about 4.5 GB). With 16 GB RAM try `ollama pull qwen2.5:14b` and type `qwen2.5:14b` in Settings.
3. In the extension's Settings pick **Ollama** and click **Test connection**.

Small models make more mistakes against the quality checks, so the automatic rewrite fires more often and an analysis can take 1 to 3 minutes on a CPU-only PC. The first request after starting Ollama is slowest because it loads the model.

**Option C: Claude Code** (only if you have a Claude plan): pick **Claude Code** in Settings. Sonnet is the default model; you can change it there.

## Setup on Windows 11 + Brave (one time, about 5 minutes)

### 1. Check Node.js
Open **CMD** and run:
```bat
node -v
```
- If `node` is not found (or is older than v18), install Node.js LTS, then close and reopen CMD:
  ```bat
  winget install OpenJS.NodeJS.LTS
  ```
- Then set up a free model (Option A or B above). Claude Code is only needed for Option C.

### 2. Get the project onto your PC
```bat
git clone https://github.com/Aaryan1809/Linkedin-Plugin.git
```
Keep this folder where it is: the helper is registered at this location. If you move it, run `install.bat` again.

### 3. Install the helper
Double-click **`helper\install.bat`**. It:
1. finds `node.exe` (and `claude` if you have it, which is optional),
2. writes `helper\config.json` (an existing one is kept, including your API key), `helper\host.bat` and the manifest `helper\com.aaryan.linkedin_outreach.json`,
3. registers the helper for Brave (plus Chrome and Edge, which is harmless if they are not installed) under `HKEY_CURRENT_USER`,
4. runs a self-test.

It should end with `OK: the helper is ready.`

To also check that a model really answers, run this in CMD from the project folder (use `ollama`, `openai` or `claude`):
```bat
node helper\host.js --self-test --live --provider ollama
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
3. **1. Connection** tab: pick your provider, click **Save settings**, then **Test connection**. It should say *Connected*.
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

## Updating to a new version

Merging new code on GitHub does not change the copy on your PC. To update:
1. In CMD, inside the project folder:
   ```bat
   git checkout main
   ```
   ```bat
   git pull
   ```
2. Open `brave://extensions` and click the reload icon on **Outreach Assistant for LinkedIn**.
3. Refresh any open LinkedIn tabs (F5).

You only need to run `helper\install.bat` again if you moved the project folder or reinstalled Node.js.

## How the messages are written

| Rule | Why |
|---|---|
| Open with an observation about *their* work, not praise | Shows you actually read it, and gives them something to react to |
| One question about a decision, trade-off or lesson in their work | Easy and fun to answer, so they reply |
| One concrete help offer when they build something ("If you ever want someone to test X, I'd be glad to") | Gives value first; phrased as willingness, never as claimed expertise |
| No self-introduction, no internship or job search in the first message | Curiosity, not need. The goal comes up later, after a few real exchanges |
| 35-90 words, plain words, no cliches | Short messages from a peer get read |

In Settings you can list the things you are glad to help with (**About me**), allow a short self-introduction (**Writing**), or turn help offers off.

## Troubleshooting

| What you see | What to do |
|---|---|
| "The helper is not installed" | Run `helper\install.bat`, then fully restart Brave (close every window). |
| "installed for a different extension ID" | The ID on `brave://extensions` must be `ckchcmpbhicajknjemnkiifjplggkpmo`. Make sure you loaded the `extension` folder from this project (its `manifest.json` fixes the ID), then run `install.bat` again. |
| "The helper stopped unexpectedly" | Run `node helper\host.js --self-test` in CMD and read the error. Usually Node.js is missing or the project folder moved. |
| "Ollama is not running" | Start Ollama (it sits in the system tray), then try again. |
| "model is not available" | Ollama: run `ollama pull <model>`. API key: check the model name in `helper\config.json`. |
| "No API key yet" / "refused your API key" | Paste the key into `helper\config.json` under `openai.apiKey`. |
| "usage limit is reached" | A free tier is used up for now. Wait, or switch provider in Settings. |
| "Claude Code is not logged in" | Only for the Claude provider. Switch to Ollama or a free key, or run `claude` and `/login`. |
| Timeout | A slow PC with a local model: raise the timeout in Settings, or use a smaller model or a free API key. |
| The draft has warnings | Small models miss some rules. Click **Write a new version**, or use a bigger model (`qwen2.5:14b`) or Option B. |
| "Refresh this LinkedIn page" | The extension was reloaded. Press F5 on the LinkedIn tab. |
| Insert does nothing | Open the chat (or the "Add a note" box) first. If LinkedIn still refuses, use **Copy** and Ctrl+V. |
| Something else | The helper log is at `%TEMP%\linkedin-outreach-helper\helper.log` (it records errors, never your messages). |

To remove everything: double-click `helper\uninstall.bat`, then remove the extension in `brave://extensions`.

## Privacy

- The page is read **only when you click Analyze**, and only the profile you are viewing. Nothing is crawled in the background.
- Your settings, resume text and outreach log are stored only in Brave's local extension storage on your PC.
- The profile text and your settings go only to the model you picked: nowhere outside your PC with Ollama, or to Groq/Google/Anthropic if you pick an API key or Claude.
- The model is told to use only facts from your settings: it never invents skills, certificates or experience for you.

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
  host.js             native messaging host: sends the prompt to the chosen provider
  lib/llm.js          Ollama + OpenAI-compatible (free keys) providers, errors
  lib/claude.js       finds and runs Claude Code (optional), timeouts, errors
  install.bat/.ps1    Windows installer (registry + manifest)
  uninstall.bat/.ps1  removes it again
tests/
  unit/               node --test (prompt, checks, helper, native messaging)
  e2e/run.mjs         loads the extension in Chromium with a fake LinkedIn page and a fake claude
  unit/llm.test.js    fake Ollama / OpenAI-style servers
```

```bash
npm test
```
```bash
npm run test:e2e
```
