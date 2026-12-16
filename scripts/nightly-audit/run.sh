#!/bin/zsh
# Nightly auto-apply audit: Claude Code, headless, in this repo, with the instructions in PROMPT.md.
# Started by ~/Library/LaunchAgents/com.jobwatch.nightlyaudit.plist at 3:00 AM. Log: scripts/.cache/nightly/run-<date>.log
set -u
REPO="${0:A:h:h:h}"
cd "$REPO" || exit 1
mkdir -p scripts/.cache/nightly
LOG="scripts/.cache/nightly/run-$(date +%Y-%m-%d).log"
{
  echo "=== nightly audit start $(date)"
  # The tree must be clean: the run commits only its own changes.
  if [[ -n "$(git status --porcelain)" ]]; then echo "working tree not clean: skipped"; git status --short; exit 0; fi
  git pull -q --ff-only origin main || { echo "git pull failed: skipped"; exit 0; }
  # A long-lived sign-in for unattended runs (`claude setup-token`), kept outside the repo, readable only by the owner.
  TOKEN_FILE="$HOME/.config/jobwatch/claude-token"
  if [[ -r "$TOKEN_FILE" ]]; then export CLAUDE_CODE_OAUTH_TOKEN="$(<"$TOKEN_FILE")"; echo "sign-in: long-lived token"; else echo "sign-in: this Mac's login (expires; run claude setup-token)"; fi
  claude -p "$(cat scripts/nightly-audit/PROMPT.md)" \
    --permission-mode acceptEdits \
    --allowedTools "Bash" "Read" "Edit" "Write" "Glob" "Grep" \
    --output-format text
  echo "=== nightly audit end $(date) (exit $?)"
} >> "$LOG" 2>&1
