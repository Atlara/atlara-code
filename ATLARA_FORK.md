# Atlara fork of OpenCode

This repository is Atlara's fork of [OpenCode](https://github.com/anomalyco/opencode)
(MIT, see `LICENSE`). It is **private** until it is ready to be published as open
source. Keep OpenCode's `LICENSE` and copyright notices intact.

## Goal

A local-first coding agent that runs on the user's own machine through the installed
Atlara app, which chooses, sizes and tunes the model for that device. The same engine
will later back Atlara's code editor and Studio's code mode, so keep Atlara-specific
behaviour in one clearly marked place rather than scattered through upstream files.

## Local profile

`atlara/opencode.local.json` is the configuration for running on the user's own machine
through Atlara (`http://127.0.0.1:27734/v1`). Start it with `atlara/run-local.ps1`
(Windows) or `atlara/run-local.sh`, which set the profile and the offline switches
(`OPENCODE_DISABLE_CLAUDE_CODE_SKILLS`, `_MODELS_FETCH`, `_AUTOUPDATE`, `_FREE_MODELS`).
With those switches nothing leaves the machine: checked through a logging proxy, the only
outside call without them was the model list from `models.opencode.ai`.
The profile keeps the standing prompt small and byte-stable, which is what lets a local model
reuse it instead of re-reading it on every step:

- only read, edit, write, glob, grep, shell and question (plus `skill` and
  `opencode_worktree_remove`, which cannot be switched off by config: they share other tools'
  permissions); `question` stays because plan mode and challenge mode ask through it;
- no Code Mode, web, subagent or image tools;
- no skills picked up from `~/.claude` (they were 57% of the system prompt on a test machine);
- no separate title request at the start of every session.

Code changes for local use are marked `ATLARA:`. The first one moves the date and environment
(working directory, platform) out of the system prompt into a note before the conversation
(`splitPerSessionInstructions` in `packages/core/src/session/model-request.ts`), so a new
project or a new day no longer invalidates the system text and tool list.

## Working rules

- `main` tracks upstream's `dev` branch plus our changes. Bring in new upstream
  releases with `git fetch upstream && git merge upstream/dev` on a branch, never by
  rewriting history.
- Pushing to `upstream` is disabled on purpose (`git remote set-url --push upstream DISABLED`).
  Fixes we want upstream go as normal pull requests from a separate public fork.
- GitHub Actions are switched off for this repo: OpenCode's workflows would use our
  Actions minutes. Re-enable only with workflows we have reviewed.
- No metrics, roadmap or internal plans in this repository: it will become public.
  Planning lives in Atlara's private tracker.
