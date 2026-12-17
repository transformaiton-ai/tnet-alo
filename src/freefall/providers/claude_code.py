"""Plans with the user's own Claude plan (Pro, Max, Team) through Claude Code.

Added by Transformaiton for Alo. Freefall's `anthropic:` provider needs an API
key; this one runs the person's own `claude` command line in print mode, so
the request uses the plan they are already signed in to.

Each request starts one `claude -p` process with:
- every built-in tool off (`--tools ""`) and no MCP servers, so Claude Code
  only writes text: the brain turns that text into actions, as for any model;
- the brain's system prompt from a temp file (`--system-prompt-file`), which
  replaces Claude Code's own coding prompt;
- an empty temp folder as its working folder and no settings files
  (`--setting-sources ""`), so no CLAUDE.md, hooks, plugins or .mcp.json
  run with it;
- no ANTHROPIC_API_KEY in its environment, so the plan login is used and an
  API key in the environment is never billed by surprise.

The screen goes in as an image block of a stream-json user message on stdin,
never to disk. Text streams back from `--include-partial-messages` events.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import sys
import tempfile
from collections import deque
from pathlib import Path
from typing import Any, AsyncIterator, Sequence

from .base import Frame, Message, ProviderError, StreamTiming, ToolSpec

BIN_ENV = "FREEFALL_CLAUDE_BIN"
INSTALL_HINT = (
    "Install Claude Code: in PowerShell run  irm https://claude.ai/install.ps1 | iex  then run claude once "
    "and sign in with your Claude account (Pro, Max or Team), then try again."
)
LOGIN_HINT = "Claude Code is not signed in. Open a terminal, run claude, sign in with your Claude account, then try again."
TIMEOUT_S = 180.0
# Env vars that would make Claude Code bill an API key or refuse to start.
DROP_ENV = (
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SSE_PORT",
)
NO_WINDOW = 0x08000000  # CREATE_NO_WINDOW: no console flashes up on Windows


def _candidates(env: dict[str, str], home: Path) -> list[Path]:
    """Places Claude Code's installers put the command, newest kind first."""
    out = [home / ".local" / "bin" / ("claude.exe" if sys.platform == "win32" else "claude")]
    if sys.platform == "win32":
        appdata = env.get("APPDATA")
        local = env.get("LOCALAPPDATA")
        if local:
            out.append(Path(local) / "Microsoft" / "WinGet" / "Links" / "claude.exe")
        if appdata:
            out.append(Path(appdata) / "npm" / "claude.cmd")
    else:
        out += [home / ".claude" / "local" / "claude", Path("/opt/homebrew/bin/claude"), Path("/usr/local/bin/claude")]
    return out


def find_claude(env: dict[str, str] | None = None, home: Path | None = None) -> str | None:
    env = dict(os.environ) if env is None else env
    home = home or Path.home()
    chosen = env.get(BIN_ENV)
    if chosen and Path(chosen).is_file():
        return chosen
    for path in _candidates(env, home):
        if path.is_file():
            return str(path)
    found = shutil.which("claude", path=env.get("PATH"))
    return found


def launch_prefix(claude: str) -> list[str]:
    """How to start it. An npm install on Windows leaves a .cmd shim, which
    can't be started without a shell: start the binary it points to instead
    (or, for an older npm package, its cli.js with node)."""
    if sys.platform == "win32" and claude.lower().endswith((".cmd", ".bat")):
        pkg = Path(claude).parent / "node_modules" / "@anthropic-ai" / "claude-code"
        for exe in (pkg / "bin" / "claude.exe", pkg / "claude.exe"):
            if exe.is_file():
                return [str(exe)]
        node = shutil.which("node")
        if (pkg / "cli.js").is_file() and node:
            return [node, str(pkg / "cli.js")]
        raise ProviderError("found Claude Code's npm shim but not the program it starts. " + INSTALL_HINT)
    return [claude]


def child_env(env: dict[str, str] | None = None) -> dict[str, str]:
    out = dict(os.environ if env is None else env)
    for name in DROP_ENV:
        out.pop(name, None)
    out.setdefault("DISABLE_AUTOUPDATER", "1")
    out.setdefault("DISABLE_TELEMETRY", "1")
    out.setdefault("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1")
    return out


def build_argv(prefix: list[str], model: str, system_file: str, settings_file: str) -> list[str]:
    argv = [
        *prefix,
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--tools",
        "",
        "--disallowedTools",
        "mcp__*",
        "--strict-mcp-config",
        "--system-prompt-file",
        system_file,
        "--settings",
        settings_file,
        "--no-session-persistence",
        "--disable-slash-commands",
        "--setting-sources",
        "",
        "--max-turns",
        "1",
    ]
    if model:
        argv += ["--model", model]
    return argv


def build_user_message(messages: Sequence[Message], images: Sequence[Frame]) -> tuple[str, dict]:
    """(system prompt, one stream-json user message). Images first, as Anthropic recommends."""
    system = "\n\n".join(m.content for m in messages if m.role == "system" and m.content)
    convo = [m for m in messages if m.role != "system" and m.content]
    if len(convo) == 1:
        text = convo[0].content
    else:
        text = "\n\n".join(f"[{m.role}]\n{m.content}" for m in convo)
    content: list[dict] = [
        {"type": "image", "source": {"type": "base64", "media_type": f.mime, "data": f.b64()}} for f in images
    ]
    content.append({"type": "text", "text": text or "Look at the screen and choose the next commands."})
    msg = {"type": "user", "message": {"role": "user", "content": content}}
    return system, msg


def friendly_error(text: str) -> str:
    low = text.lower()
    if any(w in low for w in ("login", "log in", "not logged", "authenticat", "api key", "oauth", "/login")):
        return LOGIN_HINT
    if "usage limit" in low or "rate limit" in low or "limit reached" in low:
        return "Your Claude plan's usage limit is reached for now. It resets later; Claude Code shows when."
    return f"Claude Code said: {text[:300]}"


class ClaudeCodeProvider:
    """Plans with the user's Claude plan through their own Claude Code."""

    supports_images = True
    supports_audio_in = False

    def __init__(self, model: str, config: Any = None):
        self.model = model.strip()
        self.name = f"claude-code:{self.model}" if self.model else "claude-code:"
        self.timing = StreamTiming()

    async def stream(
        self,
        messages: list[Message],
        *,
        images: Sequence[Frame] = (),
        tools: Sequence[ToolSpec] = (),
        max_tokens: int = 800,
    ) -> AsyncIterator[str]:
        self.timing = StreamTiming()
        claude = find_claude()
        if not claude:
            raise ProviderError("Claude Code is not installed. " + INSTALL_HINT)
        system, user_msg = build_user_message(messages, images)
        work = tempfile.mkdtemp(prefix="freefall-claude-")
        proc: asyncio.subprocess.Process | None = None
        err: deque[str] = deque(maxlen=20)
        err_task: asyncio.Task | None = None
        try:
            sys_file = os.path.join(work, "system.txt")
            set_file = os.path.join(work, "settings.json")
            Path(sys_file).write_text(system or "You plan computer actions.", encoding="utf-8")
            Path(set_file).write_text(json.dumps({"alwaysThinkingEnabled": False}), encoding="utf-8")
            argv = build_argv(launch_prefix(claude), self.model, sys_file, set_file)
            kwargs: dict[str, Any] = {}
            if sys.platform == "win32":
                kwargs["creationflags"] = NO_WINDOW
            try:
                proc = await asyncio.create_subprocess_exec(
                    *argv,
                    cwd=work,
                    env=child_env(),
                    stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    limit=32 * 1024 * 1024,
                    **kwargs,
                )
            except OSError as exc:
                raise ProviderError(f"could not start Claude Code ({exc.strerror or exc}). " + INSTALL_HINT) from exc

            async def drain() -> None:
                assert proc and proc.stderr
                while line := await proc.stderr.readline():
                    err.append(line.decode("utf-8", "replace").rstrip())

            err_task = asyncio.create_task(drain())
            assert proc.stdin and proc.stdout
            proc.stdin.write((json.dumps(user_msg, separators=(",", ":")) + "\n").encode("utf-8"))
            await proc.stdin.drain()
            proc.stdin.close()
            self.timing.headers_at = None
            sent = 0
            pending: list[str] = []
            loop = asyncio.get_running_loop()
            deadline = loop.time() + TIMEOUT_S
            while True:
                left = deadline - loop.time()
                if left <= 0:
                    raise ProviderError("Claude Code took too long to answer")
                try:
                    line = await asyncio.wait_for(proc.stdout.readline(), timeout=left)
                except asyncio.TimeoutError as exc:
                    raise ProviderError("Claude Code took too long to answer") from exc
                except (ValueError, asyncio.LimitOverrunError):
                    continue
                if not line:
                    break
                try:
                    ev = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(ev, dict):
                    continue
                kind = ev.get("type")
                if kind == "system" and self.timing.headers_at is None:
                    self.timing.headers_at = loop.time()
                elif kind == "stream_event":
                    inner = ev.get("event") or {}
                    if inner.get("type") == "content_block_delta":
                        delta = inner.get("delta") or {}
                        text = delta.get("text") if delta.get("type") == "text_delta" else None
                        if isinstance(text, str) and text:
                            sent += len(text)
                            self.timing.mark_token()
                            yield text
                elif kind == "assistant" and sent == 0:
                    # An older Claude Code with no partial messages: keep the whole reply
                    # until the result says it was a real answer, not an error notice.
                    msg = ev.get("message") or {}
                    if msg.get("model") != "<synthetic>":
                        for block in msg.get("content") or []:
                            if isinstance(block, dict) and block.get("type") == "text" and block.get("text"):
                                pending.append(block["text"])
                elif kind == "result":
                    usage = ev.get("usage") or {}
                    self.timing.input_tokens = usage.get("input_tokens")
                    self.timing.output_tokens = usage.get("output_tokens")
                    if ev.get("is_error") or (ev.get("subtype") not in (None, "success") and sent == 0):
                        raise ProviderError(friendly_error(str(ev.get("result") or ev.get("subtype") or "error")))
                    if sent == 0:
                        whole = "".join(pending) or (ev.get("result") if isinstance(ev.get("result"), str) else "")
                        if whole:
                            sent += len(whole)
                            self.timing.mark_token()
                            yield whole
                    self.timing.mark_done()
                    return
            await proc.wait()
            tail = " | ".join(list(err)[-3:])[-300:]
            if sent:
                self.timing.mark_done()
                return
            raise ProviderError(friendly_error(tail) if tail else f"Claude Code stopped (exit {proc.returncode})")
        finally:
            if proc and proc.returncode is None:
                try:
                    proc.kill()
                    await proc.wait()
                except (ProcessLookupError, OSError):
                    pass
            if err_task:
                err_task.cancel()
            shutil.rmtree(work, ignore_errors=True)


def create(model: str, config: Any) -> ClaudeCodeProvider:
    return ClaudeCodeProvider(model, config)
