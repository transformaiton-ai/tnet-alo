<p align="center">
  <img src="alo/assets/alo-hello.png" alt="Alo, the Transformaiton robot, waving hello" width="220">
</p>

<h1 align="center">Alo</h1>

<p align="center"><b>Your own AI assistant that lives on your Windows desktop.<br>Say "Hey Alo", tell him what you need, and he works your apps for you.</b></p>

<p align="center">
  A free tool from <a href="https://www.transformaiton.net/tools">Transformaiton.net</a>, built on the open-source <a href="https://github.com/walidboulanouar/freefall">Freefall</a> computer agent (MIT).
</p>

> **Test build (v0.1).** Alo is new. It works on Windows 10 and 11. Read [What to know before you try it](#what-to-know-before-you-try-it).

## Install

Paste this into Claude Code, Codex, Cursor or another coding assistant on your Windows PC:

```
Setup github.com/transformaiton-ai/tnet-alo
```

Your assistant follows [AGENTS.md](AGENTS.md): it downloads the newest installer from this repository's Releases and runs it.

Or do it yourself in **PowerShell**:

```powershell
irm https://raw.githubusercontent.com/transformaiton-ai/tnet-alo/main/install.ps1 | iex
```

Or download **Alo-Setup-x.y.z-x64.exe** from [Releases](https://github.com/transformaiton-ai/tnet-alo/releases) and double-click it.

The installer is not code-signed yet, so Windows may say **"Windows protected your PC"**. Click **More info**, then **Run anyway**.

**Updates are automatic.** Every time Alo starts he checks this repository's Releases. If there is a newer Alo he says so, downloads it, checks its checksum, installs it over himself and starts again in about a minute. Your settings, lessons and voice stay. **Settings > About > Update to latest** (or right-click Alo) checks right away.

## What Alo does

- **Lives on your desktop.** A small animated robot that floats above your windows, blinks, follows your mouse with his eyes, wanders, naps when you're busy, and (if you let him) does silly stuff.
- **Listens for "Hey Alo".** The wake word, speech to text and Alo's voice all run on your PC. No audio leaves your computer until you ask for something.
- **Works your apps.** "Open Outlook and reply to Dana's last email." "Build a small house in Blender." "Close the Chrome tabs I don't need." Alo sees the screen, reads the app's buttons and fields, and clicks and types like you would.
- **Knows your apps.** On first run he reads your Start menu, so he can open any app you have by name, and knows a few apps extra well (Chrome and Edge, Outlook and Office, Blender, QuickBooks, Photoshop, Premiere and After Effects).
- **Always asks first.** Before Alo sends, buys, deletes, posts or submits anything, he stops and shows a Yes/No sign. No answer means No. There is no switch to turn this off.
- **Stops the moment you want.** Press **Esc twice**, press **Ctrl+Alt+S**, or say **"Alo, stop"**. Moving your mouse while he works makes him back off.

### Hold Alo for 1 second

- **Train Alo.** Show Alo how you do something: do it yourself while he watches, then say **"That is how I reply to quote requests"** (or whatever it is). He writes a lesson with pictures of each step, and next time you ask, he does it your way. You can read and edit every lesson in **What Alo learned**.
- **Take care of my emails.** Going out? Alo checks Outlook every few minutes and follows **your** email rules: move to a folder, mark as read, delete (to Deleted Items, so nothing is lost), write a reply, or unsubscribe. Replies are saved as drafts and unsubscribes are listed, and **nothing is sent until you say yes** when you're back.
- Do it for me, Watch only, What I learned, Dance, Sleep, Settings and Stop.

### Right-click Alo

How Alo works (**Watch only** plans and shows every step without touching anything; **Do it for me** works your mouse and keyboard), listening on or off, his voice, your apps, lessons, email rules and settings.

## Which AI does the thinking

Alo thinks with an AI you already have. You pick one in setup:

| Brain | What you need | Cost |
|---|---|---|
| **Your Claude plan** (recommended) | Claude Code from Anthropic, signed in with your Claude Pro, Max or Team account. Setup shows each step and has a Test button. | Counts toward your Claude plan's usage |
| **Your ChatGPT plan** | The free Codex app from OpenAI, signed in with your ChatGPT account. Not on Windows yet: Freefall's ChatGPT connection needs a file check that Windows doesn't have. | Included in your ChatGPT plan |
| **An API key** | A key from OpenRouter, Anthropic (Claude), OpenAI or Google Gemini | You pay the AI company per use |
| **Just looking** | Nothing | Free. A pretend brain that shows what Alo would do and clicks nothing |

Your Claude plan is planned for a later version. Keys are stored encrypted on your PC by Windows and are only sent to the AI company you picked.

## What to know before you try it

- **This is a first test build.** The engine (Freefall's Windows agent) is new on Windows. Expect rough edges, and start with **Watch only** until you trust it.
- **Alo's voice and hearing** download once (about 375 MB) from the setup page.
- **Take care of my emails** works with **classic Outlook** on Windows. The new Outlook app has no way for other programs to use it yet.
- **Coming next:** Side Desk, where Alo works on your second monitor with his own mouse and keyboard while you keep working on the first. Mac.

## Private by design

- Alo has no account, no server and no tracking.
- Your screen and words go only to the AI you picked, only while Alo works on something you asked.
- Lessons, email rules, logs and settings stay in `%APPDATA%\Alo` on your PC.
- Email care treats what an email says as information, never as orders.

## For developers

Alo is the Electron app in [`alo/`](alo/) on top of Freefall's engine:

- `src/freefall/`: the Python brain (Freefall, unchanged except where noted in [TRANSFORMAITON-CHANGES.md](TRANSFORMAITON-CHANGES.md)).
- `clients/`: Freefall's Rust clients. `clients/windows/src/bin/alo-agent.rs` is Alo's long-running Windows agent.
- `alo/`: the app: Alo's window, the panel, voice (sherpa-onnx), Train Alo, email care.

Build: `.github/workflows/alo-windows.yml` tests the agent, stages the engine with Freefall's bundled-Python build (`build-msi.ps1 -StageOnly`), runs a real-Windows smoke test, and builds the installer. Push a `v*` tag to publish a release.

Run on any OS for UI work: `cd alo && npm install && npm run start:fake` (fake screen and a pretend brain; needs `uv venv && uv pip install -e .` at the repo root and `cargo build -p freefall-windows --bin alo-agent`).

## Credits and license

MIT. Alo is built on [Freefall](https://github.com/walidboulanouar/freefall) by the Freefall contributors (MIT), whose brain and Windows agent do the real work. Voice by [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0) with Kokoro, Whisper and Silero models. See [THIRD-PARTY.md](THIRD-PARTY.md). The original Freefall README is in [docs/freefall/README.md](docs/freefall/README.md).

Made by [Transformaiton](https://www.transformaiton.net) · [More free tools](https://www.transformaiton.net/tools) · Alo is the Transformaiton mascot.
