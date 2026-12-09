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
  claude -p "$(cat scripts/nightly-audit/PROMPT.md)" \
    --permission-mode acceptEdits \
    --allowedTools "Bash" "Read" "Edit" "Write" "Glob" "Grep" \
    --output-format text
  echo "=== nightly audit end $(date) (exit $?)"
} >> "$LOG" 2>&1
