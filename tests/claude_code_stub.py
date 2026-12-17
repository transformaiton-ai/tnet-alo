"""Stands in for the `claude` command in tests of providers/claude_code.py.

Reads one stream-json user message, checks the flags Freefall must pass,
then prints Claude Code's stream-json events. STUB_MODE picks the reply."""

import json
import os
import sys

args = sys.argv[1:]
need = ["-p", "--input-format", "--output-format", "--include-partial-messages", "--strict-mcp-config"]
missing = [f for f in need if f not in args]
tools_ok = "--tools" in args and args[args.index("--tools") + 1] == ""
msg = json.loads(sys.stdin.readline())
content = msg["message"]["content"]
images = sum(1 for b in content if b.get("type") == "image")
text = content[-1]["text"]
system = open(args[args.index("--system-prompt-file") + 1], encoding="utf-8").read()
mode = os.environ.get("STUB_MODE", "ok")
out = sys.stdout


def emit(ev):
    out.write(json.dumps(ev) + "\n")
    out.flush()


emit({"type": "system", "subtype": "init", "tools": [], "mcp_servers": []})
if mode == "login":
    emit({"type": "assistant", "message": {"model": "<synthetic>", "content": [{"type": "text", "text": "Not logged in"}]}})
    emit({"type": "result", "subtype": "success", "is_error": True, "result": "Not logged in · Please run /login"})
    sys.exit(1)
reply = (
    f"missing={missing} tools_ok={tools_ok} images={images} key={'ANTHROPIC_API_KEY' in os.environ} "
    f"cwd_empty={sorted(os.listdir('.')) == ['settings.json', 'system.txt']} system={system!r} text={text!r}"
)
if mode == "whole":
    emit({"type": "assistant", "message": {"model": "claude-x", "content": [{"type": "text", "text": reply}]}})
else:
    for i in range(0, len(reply), 7):
        emit({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": reply[i : i + 7]}}})
emit({"type": "result", "subtype": "success", "is_error": False, "result": reply, "usage": {"input_tokens": 5, "output_tokens": 9}})
