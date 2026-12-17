# Changes to Freefall

Alo starts from [Freefall](https://github.com/walidboulanouar/freefall) at commit 9f629e494186bab87a19731037c3d03981a15d91 (v0.2.0, MIT).

## Left out of this repository
- `app/` (Freefall's macOS app), `docs/`, `benchmarks/`, `BENCHMARKS.md`, `assets/sponsors/`. Alo is a Windows app.
- Freefall's GitHub workflows, CODEOWNERS and dependabot config moved to `docs/freefall/` (not active here). Alo's build is `.github/workflows/alo-windows.yml`.
- Freefall's README, CONTRIBUTING and SECURITY moved to `docs/freefall/`.

## Added
- `alo/`: the Alo app (Electron): the character window, the panel, local voice, Train Alo, email care, the Start-menu app finder.
- `clients/windows/src/bin/alo-agent.rs`: a long-running Windows agent that Alo drives with JSON lines. It hands every confirmation back to Alo, opens apps by Start-menu id and links, and proves to the brain that it is the owner app (so drive mode is allowed).

## Changed
- `clients/core/src/safety.rs`: `ConfirmPolicy::Ask`, so a confirmation is held for the person to answer instead of being answered by the client.
- `clients/core/src/session.rs`: held confirmations (`take_confirms`, `answer_confirm`), `stop_now`, an app opener hook, owner proof in session create, the shared `abort` path.
- `clients/core/src/privacy.rs`: `private_display` is public (the agent uses it).
- `clients/protocol/src/lib.rs`: `owner_nonce` and `owner_proof` on `SessionCreate` (optional, the same fields Freefall's brain already checks).
- `clients/windows/Cargo.toml`: the `alo-agent` binary and `serde_json`; `Cargo.lock` to match.
- `clients/windows/packaging/build-msi.ps1`: builds `alo-agent` too, and `-StageOnly` stops after the stage folder (Alo's installer ships it as its engine).
- `LICENSE`: adds Transformaiton's copyright line under the Freefall contributors' line.

The Python brain in `src/freefall/` is unchanged.

- `src/freefall/providers/claude_code.py` (new): `claude-code:` / `claude-plan:` provider that plans with the user's own Claude plan through their Claude Code CLI in print mode (no tools, no MCP, no settings files, empty temp folder, no API key in its environment). Registered in `providers/__init__.py`; listed as needing no key in `cli.py`. Tests: `tests/test_claude_code_provider.py`, `tests/claude_code_stub.py`.
