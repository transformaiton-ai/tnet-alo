"""providers/claude_code.py: the user's Claude plan through Claude Code (Transformaiton for Alo)."""

import asyncio
import sys
from pathlib import Path

import pytest

from freefall.providers import get_provider
from freefall.providers.base import ProviderError
from freefall.types import Frame, Message

STUB = Path(__file__).with_name("claude_code_stub.py")


@pytest.fixture
def stub(tmp_path, monkeypatch):
    if sys.platform == "win32":
        exe = tmp_path / "claude.cmd"
        exe.write_text(f'@"{sys.executable}" "{STUB}" %*\n')
        pytest.skip("a .cmd shim is run through node on Windows; covered by the app's own check")
    exe = tmp_path / "claude"
    exe.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{STUB}" "$@"\n')
    exe.chmod(0o755)
    monkeypatch.setenv("FREEFALL_CLAUDE_BIN", str(exe))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-should-not-pass")
    return exe


def run(provider, images=()):
    async def go():
        out = ""
        async for t in provider.stream(
            [Message("system", "plan carefully"), Message("user", "open Outlook")], images=images
        ):
            out += t
        return out

    return asyncio.run(go())


def test_streams_text_with_no_tools_and_no_api_key(stub):
    p = get_provider("claude-code:")
    frame = Frame(jpeg=b"\xff\xd8\xff", width=10, height=10, t=0.0)
    out = run(p, images=[frame])
    assert "missing=[]" in out and "tools_ok=True" in out
    assert "images=1" in out and "key=False" in out and "cwd_empty=True" in out
    assert "system='plan carefully'" in out and "text='open Outlook'" in out
    assert p.timing.output_tokens == 9


def test_whole_message_fallback(stub, monkeypatch):
    monkeypatch.setenv("STUB_MODE", "whole")
    assert "tools_ok=True" in run(get_provider("claude-plan:sonnet"))


def test_not_signed_in_is_a_plain_error(stub, monkeypatch):
    monkeypatch.setenv("STUB_MODE", "login")
    with pytest.raises(ProviderError, match="not signed in"):
        run(get_provider("claude-code:"))


def test_missing_claude_says_how_to_install(monkeypatch, tmp_path):
    monkeypatch.setenv("FREEFALL_CLAUDE_BIN", str(tmp_path / "nope"))
    monkeypatch.setenv("PATH", str(tmp_path))
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    with pytest.raises(ProviderError, match="not installed"):
        run(get_provider("claude-code:"))
