# Atlara fork of OpenCode

This repository is Atlara's fork of [OpenCode](https://github.com/anomalyco/opencode)
(MIT). Atlara Code is released under the Apache License 2.0 (`LICENSE`); OpenCode's MIT licence
and copyright notice are kept in `LICENSE-OPENCODE`, as MIT requires (see `NOTICE`). Keep both.

## Goal

A local-first coding agent that runs on the user's own machine through the installed
Atlara app, which chooses, sizes and tunes the model for that device. The same engine
will later back Atlara's code editor and Studio's code mode, so keep Atlara-specific
behaviour in one clearly marked place rather than scattered through upstream files.

## Local profile

`atlara/opencode.local.json` is the configuration for running on the user's own machine
through Atlara (`http://127.0.0.1:27734/v1`). To try the agent, run the launcher from the
project folder you want to work in:

```powershell
powershell -File <repo>\atlara\run-local.ps1            # Windows
sh <repo>/atlara/run-local.sh                           # macOS / Linux
```

The launcher:

- builds this checkout into one program (`packages/cli/dist/cli-<os>-<arch>/bin/opencode`,
  a few minutes, needs Bun) on first use, and again only when a newer commit changes
  `packages/` (`-Rebuild` / `--rebuild` for uncommitted edits);
- picks the model: `-Model` / `--model` or `ATLARA_CODE_MODEL`, else the coding model the Atlara
  app chose for this machine (`GET 127.0.0.1:27734/api/model-roles`: tool-capable, the most
  capable one that runs comfortably here), else, with an Atlara version that does not publish
  one yet, the smallest installed model that can use tools. It prints who chose;
- passes the model and address in `OPENCODE_CONFIG_CONTENT`, over the profile;
- sets the offline switches (`OPENCODE_DISABLE_CLAUDE_CODE_SKILLS`, `_MODELS_FETCH`,
  `_AUTOUPDATE`, `_FREE_MODELS`);
- runs with `--standalone`, a private server, because the shared background service may have
  been started with other settings and would ignore these.

`-StandIn` / `--stand-in` swaps Atlara for `atlara/dev/stand-in-model.mjs`, which answers every
request with the same four-step plan and never edits anything. It lets you click through Plan,
the challenge question and the approval form on a machine with no model.
With those switches Atlara Code itself calls nothing outside the machine: checked through a
logging proxy, the only outside call without them was the model list from `models.opencode.ai`.
The agent can still reach the web when it decides to, with `webfetch`, `websearch` and the desktop
app's browser. `websearch` offers **Atlara** first (`packages/core/src/plugin/websearch/atlara.ts`): free and
keyless. With the Atlara app running it searches through the app's agent (`POST
127.0.0.1:27734/api/web-search`); without it (not installed, not running, or too old for the route) it does
the same read-only DuckDuckGo search itself (HTML page, then Lite), and the first such search in a session
tells the model that the Atlara app adds free local models (a basic fallback,
not a dead end). Either way the query goes from this computer to DuckDuckGo, never through Atlara's
servers. Exa, Firecrawl and the others still work with their own keys.
The profile keeps the standing prompt small and byte-stable, which is what lets a local model
reuse it instead of re-reading it on every step:

- read, edit, write, glob, grep, shell and question (plus `skill` and
  `opencode_worktree_remove`, which cannot be switched off by config: they share other tools'
  permissions); `question` stays because plan mode and challenge mode ask through it;
- web and browser tools are ON for every model: `webfetch`,
  `websearch`, and Code Mode (`execute`), which the desktop app's browser runs through. Developers
  using local models for coding usually run 8B+ models, which can drive them. They were off until
  then to keep local prompts small;
- no image tools, and no sub-agents (`subagent`) for models on this computer: the profile leaves the
  tool on and `atlara-local-tools.ts` removes it from requests to Atlara, LM Studio and Ollama models, so
  cloud models can still send helpers to explore a codebase;
- no skills picked up from `~/.claude` (they were 57% of the system prompt on a test machine);
- sessions are named for every model (`atlara-titles.ts`): cloud models use OpenCode's own title
  request; a model on this computer names the session from the first message at once and writes a short
  title in the background once the first reply is done (never beside the conversation, which may be the
  only one the runtime keeps cached); a session still unnamed after its first reply takes its first
  message. Measured 2026-11-30 on llama-server (qwen3.5:2b): the title request took ~6 s after the reply
  and the next message was not read any slower.

Code changes for local use are marked `ATLARA:`. The first one moves the date and environment
(working directory, platform) out of the system prompt into a note before the conversation
(`splitPerSessionInstructions` in `packages/core/src/session/model-request.ts`), so a new
project or a new day no longer invalidates the system text and tool list.

## First launch

The splash shows the Atlara Code icon and name, what the window is waiting for, and a tip
(`packages/desktop/src/renderer/startup/atlara-splash.tsx`). The setup is a screen over the whole window; it
reuses what startup already learned about the local model and is prepared behind the splash, so it appears
complete.

The desktop app's first launch is two steps (`packages/app/src/new-session/atlara-setup-dialog.tsx`,
wired in `packages/desktop/src/renderer/onboarding/atlara-setup.tsx`): where the AI runs (this
computer, or also Atlara Cloud, connected in the browser or with an API key that is checked before it
is saved), then which folder to work in. It shows once per install, existing installs included, and replaces OpenCode's own first
launch, which created `Documents/Default Project` without asking. A practice folder, when chosen, is
`~/AtlaraCode/practice`.

## Plan first, then apply

The local profile starts every session in the read-only Plan agent (`default_agent: "plan"`;
Tab still switches to Build for a quick edit). When Plan finishes a reply that contains a plan,
`packages/core/src/plugin/atlara-plan-approval.ts` asks the developer directly, not through
the model (small models forget to ask): **Apply the plan**, **Keep planning**, or type a change.
Apply switches to Build and sends an ordinary "plan approved, implement it" message, so one
`/undo` (`<leader>u`) rolls back everything it changed; the form says so. A new message from
the developer cancels a pending question. Plan and Build send the same tool list, so the switch
costs no prompt re-read.

Questions are not plans: when the developer's message asks for an answer ("read CLAUDE.md and tell
me your understanding", "why is the count wrong?") and names no change (add, fix, change, …), the
reply is never offered for approval or challenged, even when it is laid out as a list
(`isQuestion`). The plan offered is the latest one since the developer last spoke, not only the
last reply: OpenCode sometimes adds its Plan mode note just after the first message, and the model
answers that note too.

End-to-end checks against a running server (`atlara/dev/`, each
`bun <script> <server-url> <project-dir> [password]`, fresh project directory each time):
`plan-approval-e2e.ts` (with challenges off), `challenge-e2e.ts`, and `questions-e2e.ts`
(question gets no form; dismissed challenge still offers the plan). `stand-in-model.mjs` works as
the model for all three.

## Challenge mode

Before a plan is applied, the agent sometimes asks the developer one question about its riskiest
part, grounded in code it read (file and line), with three options and no hint which is right;
after the answer it says in a sentence or two whether they were right and why. The app decides
when (`packages/core/src/plugin/atlara-challenge.ts`, pure rules); the model only writes the
question, through the `question` tool, prompted by a per-turn note (the standing prompt is
unchanged). The approval form that follows adds **Apply, and stop challenging me here**.

- Levels: `off`, `sometimes` (default: at most once per session, only for plans touching
  migrations, deletions, auth/secrets, concurrency, public APIs or payments, or with 4+ steps),
  `mentor` (every plan). Never when the request says hotfix, urgent or "just do it".
- Where the level comes from: the developer's own "stop challenging me here" (kept in local
  storage for that project), then the repo's `.atlara/config.json` (`{"challenge": "mentor"}`,
  so a company can set it for new joiners), then `ATLARA_CHALLENGE`, then `sometimes`.
- Rubber-stamping: approving a plan faster than a quick skim (8 words a second, at least 4 seconds;
  `Challenge.rubberStamped`) counts; two in a row in a project make `sometimes` check small plans
  too (up to two checks a session). A typed change, an answered check or taking time to read resets
  it. The count is kept on the device per project, like the opt-out.
- The Apply prompt says what the plan touches, worked out from its text without a model call
  (`summarizePlan` / `describePlan`): steps, files, risk areas, and the riskiest step to read.
- Answers and scores are never stored or sent anywhere.
- Dismissing the question (or stopping the turn) still brings up the approval form with
  **Apply, and stop challenging me here**: the turn ends without the usual idle check, so the plugin
  also watches for the end of a turn while a challenge is open.

## Cursor rules

Besides OpenCode's own `AGENTS.md` / `CLAUDE.md`, the agent reads Cursor's project rules
(`packages/core/src/plugin/atlara-cursor-rules.ts`), so nobody has to rewrite them:
`.cursorrules` and `.cursor/rules/*.mdc` rules with `alwaysApply: true` are included in full;
glob, description-only and manual rules are listed in a short index that tells the agent when to
`read` each one. Nested `.cursor/rules` folders (`packages/web/.cursor/rules/`, skipping `node_modules` and
the like) are read too, as Cursor does: their rules apply only to work in that folder, so they are listed (globs
made relative to the project root), never inlined. Changes in a nested folder are picked up on the next rescan.

## Importing Claude Code and Codex conversations

`/import` (`atlara-import.ts`) lists this project's saved Claude Code conversations
(`~/.claude/projects/<path with non-alphanumerics as "-">/*.jsonl`, or `$CLAUDE_CONFIG_DIR`) and Codex
rollouts whose folder is the project or inside it (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl[.zst]`, or
`$CODEX_HOME`; only the newest 150 files are opened), newest first. `/import <file>` takes one file. The pick
arrives as one notice in the session: a condensed record (`atlara-import-sources.ts`: the person's messages,
the agent's replies cut to a length, its actions as one line per run; tool output, thinking, sub-agents and
the tools' own scaffolding left out; over 16,000 characters the first request and the latest part are kept),
fenced as past work, and the model is asked for a short recap before touching files. Cursor keeps chats in an
unpublished internal database and is not read.

## Memory: a smaller provider catalogue

Measured 2026-11-28 on Windows (beta 10): Atlara Code keeps ~786 MB for itself at idle, ~495 MB of it in the
agent server once a session has run, ~290 MB in the desktop app. A 150-turn session adds ~100 MB at peak, mostly
returned, so the fixed cost matters most. The biggest single part was OpenCode's built-in models.dev catalogue
(327 providers, ~10,000 models, ~90 MB held), though Atlara Code hides most of it. `trimCatalogue` in
`packages/core/src/models-dev.ts` keeps `ATLARA_PROVIDERS` (the providers developers connect, ~1,600 models)
for the bundled, cached and fetched catalogue, before decoding: ~75 MB less in the agent server. A catalogue
file the developer points at is kept whole, and `ATLARA_ALL_PROVIDERS=1` keeps every provider. OpenCode's own
catalogue tests (`models.test.ts`, made-up providers) run with that switch on. Other measured options, not
applied: GPU drawing off in the desktop app (~43 MB, costs CPU), the goal and warming plugins (~35 MB).

## Local model guard

`packages/core/src/plugin/atlara-context-guard.ts`. Two parts. (1) Real windows: OpenCode assumes 200K
tokens for a model without a limit, so it never compacted a long local conversation and Ollama silently
truncated the start of the prompt. The plugin reads each installed local model's window from the Atlara
agent's `/v1/models` (`context_window`, in recent versions of the Atlara app) or, for an older agent, from the `num_ctx`
Atlara bakes into each Ollama model (`/api/show`), and sets `limit.context` (and a matching output limit,
at most 8192) through a provider transform, so OpenCode's own automatic compaction works. Unknown windows are
left alone. (2) A heads-up: when a local conversation passes 70% of its window (again at 90%; re-armed below
50% after compaction) a form says how full it is and that Atlara compresses automatically, and offers keep
going / compress now / switch to the largest installed model with a clearly bigger window / Atlara Cloud
(auto) when a key is connected. The point is to show that Atlara is looking after the conversation.

## Check the work after applying

`packages/core/src/plugin/atlara-check-after-apply.ts`. When the Build agent finishes the turn that
implemented an approved plan (the last user message is `APPLY_PROMPT`), the idle hook adds one synthetic
message asking it to run the project's own checks and report in plain words: what changed and why, file
by file, what each check showed, what to look at. The checks come from the project's files, quickest first,
at most three (`package.json` typecheck / lint / test with the project's package manager; `cargo test`;
`go vet` + `go test`; `pytest`; a Makefile `test` target when nothing else is known), never from the model.
With none found it runs nothing and still explains the change. The agent runs them with its ordinary shell
tool, so permission settings apply, and does not fix failures unless asked. Once per applied plan (a map per
session). Off per project with `.atlara/config.json` `{"checkAfterApply": false}`. Why: the top complaint
about coding agents is "almost right" changes nobody checked.

## Name

The product is **Atlara Code**: the start-screen logo (`packages/tui/src/logo.ts`), window titles
("Atlara Code", "AC | <session>"), the name in the model's instructions, the ACP agent name and the
command (`atlara-code`, set in `packages/cli/script/build.ts`). The launcher builds it as
`<atlara/VERSION>-beta.g<commit>` on the `atlara` channel, so its sessions live in their own
`opencode-atlara.db`. Internal names (`OPENCODE_*` variables, `~/.opencode`, package names,
upgrade and OpenCode-service messages) stay as upstream has them, which keeps upstream merges
small; nobody sees them in normal use.

Everything a model reads (system prompts, the built-in `opencode` and `report` skills, tool
descriptions, `/init`, Claude Code harness notes) and the text people see (CLI help, TUI and app
strings, crash reports, OAuth pages, the web fetch User-Agent) says Atlara Code. Upstream merges
bring new prompt files and strings that say OpenCode (the generic system prompt
`session/runner/prompt/system.txt` arrived that way and reached users' requests): after a merge,
`git grep -n "OpenCode"` in prompt `.txt`/`.md` files and new strings. "OpenCode" stays where it names
OpenCode itself: its hosted services (Console, Go, Zen, Free, Web Search) and their errors, the
licence and trademark notices, docs links to opencode.ai, the "OpenCode" colour theme, and the
installers that really install upstream OpenCode (remote SSH/WSL servers, the CLI self-updater).

## Desktop app

`packages/desktop` (Electron) is the same agent in a window: chat, plans, diffs to review,
several sessions side by side. It bundles the CLI and runs it as a background service. Its
`prod` channel is Atlara Code:

- identity: `ai.atlara.code`, "Atlara Code", its own icon in `icons/prod` (the Atlara mark with a
  dark `< >` code mark in place of the inner dot), link scheme `atlara-code://` (it never claims
  OpenCode's `opencode://`);
- no update feed (`publish` left out), so electron-builder writes no `app-update.yml` and the
  updater stays off: updates come with the Atlara app;
- on start (`src/main/lifecycle/atlara-local.ts`) it applies the same local profile, offline
  switches and Atlara-chosen coding model as the launcher, before the background service starts;
- the wordmark ("atlara code" on OpenCode's 6px grid, with narrower t, l and r so the spacing is
  even; 270 units wide) is generated for the shared logo, the large outline wordmark, the
  new-session wordmark and its pin board, and the About page;
- providers: Atlara on this computer is the default model; any other provider (Anthropic, OpenAI,
  OpenRouter, ...) can be connected when needed, with model lists from the bundled catalogue.
  OpenCode's own paid services (Console/Zen, Go) are not offered: refused by the profile
  (`disabled_providers`) and hidden in the app (`packages/app/src/providers/catalog/hidden.ts`),
  including the Usage command. A developer's own Ollama or LM Studio is found by itself, as in OpenCode,
  with or without an Atlara account. Only where local models come from a running Atlara app is `ollama`
  switched off (`atlara-local.ts`), because the app's own Ollama would list the same models twice;
- product-name text says Atlara Code in every language; OpenCode's own services (Go, Console,
  Zen, free models), its documentation and the trademark notice keep their names.

The background service outlives the app and the next launch adopts it, keeping the settings it was
started with. So the app saves a fingerprint of those settings (profile contents, offline switches,
Atlara's model, CLI version) in its user-data folder and, when they differ at launch, stops the
running service so a fresh one starts with the current settings
(`restartIfSettingsChanged` in `src/main/service/background-service.ts`). The same stamp records a
SHA-256 of the Atlara Cloud key the service got (`src/main/lifecycle/atlara-service-stamp.ts`): the
Atlara app's App Bridge opens Atlara Code with the account's key in `ATLARA_API_KEY` for that launch
only, so a launch with a key the service lacks restarts it, and a later launch without one (Start
menu, Dock) keeps a running service that has it. A key saved in Atlara Code itself still comes first.

What the app passes is the linked computer's device credential (`dev-ng-...`), which can do more than an
API key, so nothing Atlara Code runs inherits it. Each Atlara Code process takes it out of its environment
as it starts and keeps it in memory (`packages/util/src/atlara-device-credential.ts`); only the Atlara Code
server it starts is given it. Code that needs the Atlara Cloud key calls `DeviceCredential.key()` or
`read(name)`, never `process.env.ATLARA_API_KEY`, and a new way of starting the server must pass
`DeviceCredential.forServer()`. An `sk-ng-` key a developer sets themselves is left alone. Shell commands,
terminals, MCP servers and `{env:ATLARA_API_KEY}` in config no longer see the device credential. This does
not hide it from the agent: a command running as the same person can still read files and processes.

At start the app checks that Atlara is answering (`src/main/lifecycle/atlara-needed.ts`). If not, it
offers **Open Atlara** (installed) or **Download Atlara** (not installed), or **Continue without
Atlara** (other providers still work). `atlara-code upgrade` only says that Atlara updates it.

Models: at start the app reads what Atlara has installed now (its `/v1/models` plus its Ollama's list) and
offers every installed model that can use tools, Atlara's choice first; a choice that is no longer
installed is skipped, and with none installed it says so and offers to open Atlara. If a model is
removed while Atlara Code runs, the runtime's "model not found" is replaced with what to do
(`packages/core/src/plugin/atlara-model-guard.ts`).

Windows installer: after `bun run pack`, copy `dist/desktop/app` elsewhere and run `bun run pack`
again with `OPENCODE_DESKTOP_APP=<that copy>`; the result is `dist/desktop/atlara-code-desktop-win-x64.exe`
(unsigned until we have a code-signing certificate). On a Mac: `sh atlara/build-mac.sh` builds
`dist/desktop/Atlara Code.app`, signed ad hoc for that Mac (not notarised).

**Signed Mac release:** Actions -> "Release Mac" (`.github/workflows/release-mac.yml`, run by hand with a
version and, optionally, the release tag to attach to). It builds on GitHub's Mac runner, signs with Atlara's
Developer ID and notarises (`atlara/release/import-mac-cert.sh`, `sign-mac.sh`, entitlements from OpenCode),
using the same `APPLE_*` secrets as the Atlara app's Mac build. It never runs for pull requests, so fork code
cannot reach the secrets.

Build on Windows, with the same `<v>` for the CLI and the app (a new version also replaces an older
running service): build the baseline CLI
(`OPENCODE_VERSION=<v> OPENCODE_CHANNEL=atlara bun run script/build.ts --single --baseline
--skip-install --skip-web-ui` in `packages/cli`), then in `packages/desktop`
`OPENCODE_CHANNEL=prod OPENCODE_VERSION=<v> bun run build` and `bun run pack`.

## Atlara Cloud

Atlara has two halves in Atlara Code. **Offline:** install the Atlara app; its models appear as
"Atlara (this computer)" (local profile). **Online:** connect **Atlara Cloud**
(`packages/core/src/plugin/atlara-cloud.ts`), at first launch or in Settings → Providers: **Connect in
browser** (`atlara-cloud-sign-in.ts`: OAuth code with PKCE back to a `127.0.0.1` port; the developer signs
in or up on cloud.atlara.ai, presses Continue, and Atlara Code gets an API key of its own; a spending limit
is set later on the dashboard's API Keys page), or paste
an API key, or set `ATLARA_API_KEY`. It offers every current chat model in Atlara's public catalogue that can use
tools (`GET https://api.atlara.ai/v1/model-catalogue`), plus `auto` (Atlara picks per request); calls are
billed to the key's workspace. The address is fixed to `https://api.atlara.ai/v1`, so the key cannot be
pointed elsewhere. Nothing is fetched until a key is connected, so offline use makes no network calls.
Other providers (OpenRouter, Anthropic, ...) can still be connected.
All of Atlara Cloud's models, `auto` included, are listed in the model picker by default (`isListedAtAnyAge` in
`packages/app/src/providers/models/models.tsx`): the catalogue has no release dates, and the picker otherwise
hides models older than six months.
The picker lists models on this computer first, with the one still downloading shown above them
(`atlara-engine-row.tsx`), then Atlara Cloud. Cloud models show the catalogue's cost level, "$" to "$$$$$"
(`cost_symbol`, passed on by the `atlara.credits` RPC), and ids are shown as readable names
(`packages/util/src/atlara-model-name.ts`).

### Downloads on a slow or broken connection

`packages/core/src/atlara-engine-link.ts` fetches the engine without a limit in total: only a minute without a single
byte ends a try, and the next one goes on from the bytes that are here (`<version>.partial`, checked against the
fingerprint before it is used). The engine resumes a model download itself, but gives up after about 45 seconds without
a connection and forgets it when it closes. So the model the developer asked for is kept in `atlara-engine-wanted.json`
until it has arrived and is asked for again; a cancelled download or one that needs the developer (a full disk) is not.
Once it is here the engine is asked to load it, which also fetches the program that runs models, so it works offline.

### Credits: running low, run out, own key refused

On Auto, a workspace whose credits ran out keeps getting answers from Atlara's free tier (free models, slower and
less capable) instead of an error. Atlara's responses say so in headers, and `packages/core/src/plugin/atlara-credits.ts`
turns them into a short form shown like the model suggestion: free tier (`X-Atlara-Service-Tier: best-effort-free`,
with the reason: credits, monthly budget or this computer's cloud limit), credits running low
(`X-Atlara-Credits-Low`), or the workspace's own provider key saved in Atlara was refused and Atlara's provider
answered on credits (`X-Atlara-Fallback-Reason: byok-failed`). Choices open Billing, the Atlara app download or
Model APIs on cloud.atlara.ai; the text also points at Settings > Providers. It never blocks the reply, closes by
itself after 90 s, and shows once per session (low credits once per run), never in sub-agent sessions. Two
requests refused outright (402) get the same form next to their error: today's free allowance is used up, or the
chosen model needs credits the workspace does not have. `packages/app/src/session/requests/atlara-credits-dock.tsx`
draws all of these in the app, with a button for each choice.

The last one stops the task, so it works differently. Its button is **Continue on Auto**: it selects Auto, which goes on
with free models, and admits a note to take up the developer's last message, like going on after a plan runs out (below).
It shows on every such refusal, waits an hour, and closes when the session runs again. Nothing moves to Auto without
that click, and it is not offered when Auto itself was refused.

In the model picker, Auto comes first in Atlara Cloud and says "Uses credits, keeps working without them"; the other Atlara
Cloud models say "Uses credits". Once Atlara's last answer showed that credits have run out, Auto says that it answers
with free models and the others "Needs credits or a plan" (`creditsOut`, read over the RPC in `packages/schema/src/atlara-credits.ts`). It is not known before the first answer after a start, and
the terminal's picker has no labels. The rules are in `packages/app/src/providers/models/atlara-credits-need.ts`.

When the workspace could buy a plan, the router adds `X-Atlara-Plan-Offer` (name, monthly credits, price, and the
first months' price while a discount applies to that workspace). The form then offers that plan first and opens
cloud.atlara.ai/plans. Prices are never written in the app: without the header there is no plan choice.

### Atlara Code Review offer

When a `/review` finishes, or a session's `gh pr create` opens a pull request, `packages/core/src/plugin/atlara-code-review-offer.ts`
offers Atlara Code Review (the GitHub App that reviews every new pull request and posts on the PR) in the same kind of
form. Only for a project whose git remote is on GitHub, once per project (remembered in plugin storage), never in
sub-agent sessions; "Don't show this again" turns it off everywhere. It never blocks the session and closes after 90 s.
"Add Atlara Code Review" opens GitHub's install page for the app.

### When a ChatGPT or Claude plan runs out

`packages/core/src/plugin/atlara-plan-limit.ts` hears a session fail with `provider.chatgpt-limit` or
`provider.claude-limit` (`to-session-error.ts` types both and reads when the plan is back; Claude's comes from Claude
Code, see `claude-agent-error.ts`) and offers ways to go on. `packages/app/src/session/composer/atlara-plan-limit.tsx`
draws them above the composer; the two talk over the RPC in `packages/schema/src/atlara-plan-limit.ts`.

- Going on selects the other model and admits a note that says to continue from where the work stopped. The message is
  not sent again. The note is drawn as a divider in place of "Switched to".
- **This computer** is suggested when the coding model Atlara chose can hold the conversation, otherwise **Atlara
  Cloud** is. The credits shown are an estimate from the conversation's size: Auto picks its model per request.
- **Wait** needs a reset time. It survives a restart (and goes on once its project is open again), keeps its project loaded, and ends when the developer writes, not
  when a helper reports back.
- Atlara Cloud is used without asking only when Settings > "When a plan runs out" says so ("Do this every time" sets
  it). The app copies that setting to the plugin, because sessions that are not on screen run out as well; the latest
  choice wins, so a window that was away cannot bring an older one back.
- What is available can change while the card is open. The selection never moves by itself from a free way to Atlara
  Cloud, so a click meant for this computer cannot spend credits.
- A session never goes back by itself. Once the plan is back, a line above the composer offers it.
- Sub-agent sessions never ask, and the terminal app shows only the error.
- It replaces upstream's "ChatGPT usage limit reached" pop-up.

## Prompt cache: what it is worth, at the moments it is lost

A coding session re-sends the whole conversation on every request; while the provider holds it in its prompt
cache it is read at the cache price. A model switch, or a pause past the cache's lifetime, re-reads all of it at
full price, and developers cannot see that. One formula, `packages/util/src/atlara-cache-state.ts`, estimates it
from the session's own replies (when the latest finished, its prompt size, the model's prices and `cache.ttl`,
5 minutes when unset). It is an estimate: the provider decides how long it keeps a cache.

- **Chip** (`packages/app/src/composer/atlara-cache-chip.tsx`): beside the model, "Cached · 1:59" (only once less than
  2 minutes are left) or "Cache likely expired · safe to switch". A click opens a short panel (a hover tooltip was easy to miss) with the prompt size,
  the share read from the cache, and that it is an estimate. Hidden for models on this computer (their cache is
  kept by memory, not time) and for providers that never report cache reads.
- **Keep warm** (`packages/core/src/plugin/atlara-keep-warm.ts`): while the cache is warm the panel offers to keep it
  warm for 15 minutes. It pings like upstream's `warming` (`ctx.session.generate` with the same keep-alive prompt,
  shortly before the cache would expire, never during a request), only for that Session and only when asked; the
  chip then reads "Kept warm · 12:30". It stops at the end, on Stop, or after a ping that rebuilt the cache instead
  of reading it.
- **Before a costly switch** (`packages/core/src/plugin/atlara-cache.ts`): when the new model would re-read the
  conversation for at least 25 credits AND 3 times the session's average turn, the request waits for a form:
  switch now, or stay on the cached model. Same provider only (only then can the request still go to the previous
  model). Size alone is no signal: most coding prompts are far over 20K tokens.
- **After an expiry** (same plugin): the free moment to switch. On Atlara Cloud the model advisor judges the new
  message (as the start-of-session suggestion does) and a good-enough model at least half the price is offered.
- The switch question waits at most 2 minutes. Model suggestions (this one and the start-of-session one) are offers,
  not questions: they close by themselves after 6 seconds. No answer keeps the developer's own choice. Sub-agent
  sessions never ask.
- Keeping every session warm from config is upstream's `warming` setting (`packages/core/src/plugin/warming.ts`).

## VS Code extension

`sdks/vscode` is OpenCode's VS Code extension, rebranded (publisher `atlara`, id `atlara.atlara-code`). Like
upstream's, it opens the agent's terminal interface in a terminal beside the editor and inserts `@file#lines`
references; it has no chat panel of its own. The Atlara parts are in `sdks/vscode/src/atlara.ts`:

- it runs `atlaraCode.cliPath`, else `atlara-code` on PATH, else the agent inside the Atlara Code desktop app
  (`%LOCALAPPDATA%\Programs\ai.atlara.code\resources\opencode-cli.exe`, `/Applications/Atlara Code.app/...`),
  never `opencode`;
- with the Atlara app running (and `atlaraCode.useLocalModels` on, the default) it starts with `--standalone`
  and the same settings as the desktop app: the local profile, the offline switches and the coding model
  Atlara chose (`/api/model-roles`), or `atlaraCode.model`. Without Atlara it starts with the user's providers.

It is built with npm (`npm run vsix`), not Bun, and released by hand with
`.github/workflows/vscode-extension.yml` to the Visual Studio Marketplace and Open VSX (Cursor, Windsurf and
VSCodium read Open VSX). Store versions are plain `x.y.z`, separate from the app's version.

## Working rules

- `main` tracks upstream's `dev` branch plus our changes. Bring in new upstream
  releases with `git fetch upstream && git merge upstream/dev` on a branch, never by
  rewriting history.
- Pushing to `upstream` is disabled on purpose (`git remote set-url --push upstream DISABLED`).
  Fixes we want upstream go as normal pull requests from a separate public fork.
- Releases are built on GitHub, which is free for this public repository: Actions -> "Release" -> Run
  workflow with the version (`release.yml`; Windows and Mac in parallel, attached to the release, with the
  Windows checksum written into the notes). `release-mac.yml` still runs alone for a Mac-only build.
  Only GitHub's own actions and `oven-sh/setup-bun` are allowed, and a first-time outside contributor's
  workflow runs wait for approval. Add back OpenCode's own workflows only after reviewing them.
- No metrics, roadmap or internal plans in this repository.
