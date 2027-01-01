# Atlara Code

<p align="center">
  <img src=".github/assets/atlara-code-demo.gif" alt="Atlara Code: runs on your computer, plans every change for you to approve, checks its own work, and imports Claude Code or Codex conversations" width="800" />
</p>

A local-first AI coding agent. It reads your project, plans a change, and makes it once you
approve, using a model that runs on your own computer, or any model in
[Atlara](https://atlara.ai)'s cloud when you want one.

## Tuned to your computer, automatically

Ollama runs the model you pick. Atlara Code also:

- **Picks the model:** a coding model that suits your computer's memory and graphics card.
- **Sizes its context window** to the memory you have free, so it can read as much of your project as your
  computer allows.
- **Finds settings that load:** if the model won't start, it tries lighter settings by itself.
- **Remembers what it has read:** instructions it has already read are saved, so it doesn't start from zero
  each time.
- **Recovers:** a model that gets stuck is started again.

Nothing else to install: sign up free or sign in, and the model downloads in the background. This works on
Windows and on Macs with Apple silicon. If you would rather run models with Ollama, connect it as a provider.

## What it adds to OpenCode

Atlara Code is based on [OpenCode](https://github.com/anomalyco/opencode). It keeps OpenCode's
agent, desktop app and terminal interface, and adds:

- **Works offline.** Once its model has downloaded, you can code without a connection. While you use a
  model on your computer, your code and prompts are not sent to any cloud model.
- **Looks after local models.** Each local model gets the context window Atlara sized for your
  computer, so long conversations are compressed before they overflow instead of silently losing their
  start. When a conversation passes 70% of the window you are told, and can keep going, compress now,
  switch to a larger installed model or, with a key, use Atlara Cloud.
- **Web and browser.** The agent can fetch pages, search the web (built in, free and with no key) and,
  in the desktop app, drive a browser to check your app as it builds it. Small local models may use
  these tools less reliably than larger ones.
- **Atlara Cloud when you need it.** Connect it in your browser (or paste an Atlara API key) in
  Settings → Providers → Atlara to use any model in Atlara's catalogue, or `auto` to let Atlara
  pick one per request. Other
  well-known providers (OpenRouter, Anthropic, OpenAI and the rest) work as in OpenCode; to keep memory
  for local models, rarely used ones are left out (set `ATLARA_ALL_PROVIDERS=1` to list them all).
- **Plan first.** A change starts as a plan you can read, edit and approve before any file is
  touched. The approval prompt says what will change.
- **Checks its own work.** After applying a plan it runs your project's own type check, lint and tests
  (found from your project files) and tells you in plain words what changed, file by file, and what the
  checks showed. It does not fix failures unless you ask. Turn it off per project with
  `.atlara/config.json` `{"checkAfterApply": false}`.
- **Understand what it does.** When you approve plans faster than you could read them, or a plan
  touches risky areas (data, security, deletes), Atlara Code asks a quick question about the plan
  first. You can skip it.
- **Suggests a cheaper model.** At the start of an Atlara Cloud session, when a model costing half as
  much or less is good enough for your task, it offers to switch. You decide.
- **Bring your Claude Code or Codex conversation.** Type `/import` to pick one of this project's
  conversations from Claude Code or Codex (or `/import <file>`) and carry on where you left off. Atlara Code
  reads a condensed record of it from your computer; nothing is uploaded.
- **Your project's rules.** Cursor rules (`.cursor/rules/`, `.cursorrules`) are followed as well
  as `AGENTS.md`.

## See it

**It asks before you approve** a plan that touches something risky:

<img src=".github/assets/atlara-code-plan-question.png" alt="Atlara Code asking what changes for yearly plans before a line of checkout code is removed" width="700" />

**It suggests a cheaper model** when one is good enough:

<img src=".github/assets/atlara-code-model-suggestion.png" alt="Atlara Code suggesting a cheaper model for the task, with options to switch or keep the current one" width="700" />

## Install

**Windows:** download
[`atlara-code-desktop-win-x64.exe`](https://github.com/Atlara/atlara-code/releases/latest/download/atlara-code-desktop-win-x64.exe)
and run it. It is signed by Saara Inc. A newly released installer can still show "Windows protected your
PC" for a while: click **More info**, check the publisher, then **Run anyway**.

**macOS (Apple silicon):** download
[`atlara-code-desktop-mac-arm64.dmg`](https://github.com/Atlara/atlara-code/releases/latest/download/atlara-code-desktop-mac-arm64.dmg),
open it and drag Atlara Code to Applications. It is signed and notarised by Apple.

**To code offline**, sign up free or sign in when Atlara Code opens: a coding model chosen for your computer downloads
in the background. You can also go on without an account and connect other providers.

## Build from source

See [ATLARA_FORK.md](ATLARA_FORK.md) for how the fork is organised, the terminal launcher, and the
Windows build steps.

## What Atlara Code reports

Nothing about you or your work, unless you connect an Atlara account. Until then, the desktop app asks Atlara whether free starter credits are on offer; that request carries no information about you or your computer beyond what any web request does, such as your IP address. Once connected, Atlara Code reports a few milestones to Atlara: it started, it answered from a model on your computer, it answered from Atlara Cloud, and a once-a-day check-in. Connecting in the browser also sends a one-way code for your computer, so free starter credits are given once per computer. Each report names the milestone and your computer's rough size (memory range, GPU type and GPU memory range, operating system), under the account you connected. It never includes your prompts, code, file names, paths or project names.

When you uninstall Atlara Code on Windows, your browser opens a short page on atlara.ai asking why. Opening it tells Atlara that Atlara Code was uninstalled, and which version. If you connected an account, a random code links it to that account; if you never did, it is linked to nobody. Answering is optional.

The code is in [`packages/core/src/plugin/atlara-app-events.ts`](packages/core/src/plugin/atlara-app-events.ts).

## Contributing

Bug reports and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Report security
issues privately as described in [SECURITY.md](SECURITY.md).

## License

Atlara Code is released under the [Apache License 2.0](LICENSE). The OpenCode code it is built on
is under the MIT License: its copyright notice and licence text are kept in
[LICENSE-OPENCODE](LICENSE-OPENCODE). See [NOTICE](NOTICE).
