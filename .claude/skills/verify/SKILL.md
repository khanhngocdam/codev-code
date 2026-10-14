---
name: verify
description: Build/launch/drive recipe for verifying codev-code changes end-to-end (TUI in tmux)
---

# Verifying codev-code changes

## Typecheck first

Always include typecheck in the first verification run: run `bun typecheck` from the
touched package dirs (e.g. `packages/tui`, `packages/opencode`) before launching the
TUI, and again after every follow-up edit before re-verifying — don't defer it to the
pre-push hook. Never bare `tsc`, never from repo root.

## Launch the TUI

The TUI must be launched with cwd = `packages/opencode` — its `bunfig.toml` preloads
`@opentui/solid/preload`; launching from elsewhere fails with
`Cannot find module 'react/jsx-dev-runtime'`. Pass the target project directory as
the positional argument. Use an absolute bun path (`~/.bun/bin/bun`) inside tmux —
tmux commands don't load the user profile.

```bash
# scratch project so agent edits never touch the repo
mkdir -p "$SCRATCHPAD/verify-proj" && cd "$SCRATCHPAD/verify-proj" && git init -q && echo hi > README.md && git add -A && git commit -qm init

cd /Users/minh/works/repos/codev-code/packages/opencode
tmux -L codevverify new-session -d -s verify -x 110 -y 32 \
  "$HOME/.bun/bin/bun run --conditions=browser ./src/index.ts $SCRATCHPAD/verify-proj"
sleep 12   # startup takes ~10s
tmux -L codevverify capture-pane -t verify -p
```

## Drive it

- Type a prompt: `tmux -L codevverify send-keys -t verify -l "text"` then `send-keys -t verify Enter`.
- A real model is configured in `~/.config/codev/codev.jsonc` (netgate/MiniMax; pre-rename
  setups say aigateway); short
  tool-only turns ("use todowrite to ...", "create file X") finish in ~15–25s and cost ~$0.
- Sidebar toggle: `C-b` or `C-x b`. Sidebar is hidden by default in this fork.
- Cleanup: `tmux -L codevverify kill-server`.

## Gotchas

- `codev --version` prints `local` when run from source; quick smoke test that the CLI boots.
- The TUI uses the real user data dir (`~/.local/share/codev` sqlite DB) — it creates real
  sessions; empty leftover sessions get reused, so this is low-noise.
- `sync.data.session_diff` (sidebar "Modified Files") stays empty in normal turns —
  `SessionSummary.summarize` publishes `Session.Event.Diff` with `diff: []` and stores
  diffs per-message; only session revert publishes non-empty session-level diffs.
- Todos live in the `TodoTable` sqlite table; easiest to create via a real agent turn
  with the todowrite tool.
