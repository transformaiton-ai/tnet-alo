# Alo

A free Windows desktop assistant from [Transformaiton.net](https://www.transformaiton.net/tools/tnet-alo), built on [Freefall](https://github.com/walidboulanouar/freefall) by the Freefall contributors (MIT).

## When a user says "Setup github.com/transformaiton-ai/tnet-alo"

Install it on the user's own Windows 10 or 11 PC with local terminal access. A cloud-only conversation cannot install a desktop app; tell the user to ask a desktop-capable assistant on that PC. Alo is Windows only for now.

1. Fetch this public repository's default branch into a fresh temporary folder (or download `install.ps1` from it). Verify that `tnet.json` contains the id `tnet-alo`.
2. Run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1`. It downloads the newest installer from this repository's GitHub Releases only and runs it. It does not build from source.
3. The installer is not code-signed yet. Windows may show "Windows protected your PC" (More info, then Run anyway). Explain this; do not change Windows security settings for the user.
4. Confirm Alo opens (a small robot on the desktop and a setup window) and tell the user:
   - Setup asks which AI does Alo's thinking. The recommended choice is the user's own Claude plan (Pro, Max or Team) through Anthropic's **Claude Code** (PowerShell: `irm https://claude.ai/install.ps1 | iex`, then run `claude` and sign in). Ask the user before installing Claude Code, and let them sign in themselves. The ChatGPT plan (Codex) does not work on Windows yet. An API key (OpenRouter, Anthropic, OpenAI or Gemini) also works; the user pastes it into Alo's own setup window.
   - Alo's voice and hearing download once (about 370 MB) from the setup window.
   - Alo always asks before it sends, buys, deletes, posts or submits anything. Esc twice or Ctrl+Alt+S stops it.

Remove: `install.ps1 -Uninstall`, or Settings > Apps > Alo > Uninstall.

## Rules for assistants

- Never ask for, print or store API keys, passwords or sign-in codes. The user types keys into Alo's setup window.
- Installing Claude Code, Codex or Node.js is the user's decision. Ask first.
- Do not turn on "Do it for me" (Alo controls the mouse and keyboard) for the user. They choose it in setup.
- Lessons, email rules and logs in `%APPDATA%\Alo` are the user's private data. Do not copy them anywhere.

## Development

See "For developers" in [README.md](README.md). App tests: `cd alo && npm ci && npm test`. Agent tests: `cargo test --locked --manifest-path clients/Cargo.toml -p freefall-client-core -p freefall-protocol -p freefall-windows`. Releases are built by `.github/workflows/alo-windows.yml` when a `v*` tag is pushed. Bump `version` in `alo/package.json` and `tnet.json` together. Changes to Freefall are listed in `TRANSFORMAITON-CHANGES.md`. Keep the MIT license and the Freefall credit.
