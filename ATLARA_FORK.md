# Atlara fork of OpenCode

This repository is Atlara's fork of [OpenCode](https://github.com/anomalyco/opencode)
(MIT, see `LICENSE`). It is **private** until it is ready to be published as open
source. Keep OpenCode's `LICENSE` and copyright notices intact.

## Goal

A local-first coding agent that runs on the user's own machine through the installed
Atlara app, which chooses, sizes and tunes the model for that device. The same engine
will later back Atlara's code editor and Studio's code mode, so keep Atlara-specific
behaviour in one clearly marked place rather than scattered through upstream files.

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
