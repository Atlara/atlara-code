# Atlara Code for VS Code

**Vibe code anywhere, even offline.** Atlara Code is a local-first AI coding agent: it reads your
project, plans a change for you to approve, makes it, and checks its own work. It runs on a model on
your own computer through the [Atlara app](https://atlara.ai/download), or on any model in Atlara's
cloud (or OpenRouter, Anthropic, OpenAI and others) when you want one.

This extension opens Atlara Code in a terminal beside your editor, in VS Code, Cursor, Windsurf,
VSCodium and other editors built on VS Code.

## Get started

1. Install the **Atlara Code** app from the
   [latest release](https://github.com/Atlara/atlara-code/releases/latest). The extension runs the
   agent that comes with it.
2. For models on your own computer, install the [Atlara app](https://atlara.ai/download) and download
   a model in it. Atlara picks the coding model that suits your computer.
3. Press `Ctrl+Esc` (`Cmd+Esc` on a Mac), or click the Atlara Code button at the top right of an
   editor.

When the Atlara app is running, Atlara Code starts on the model Atlara chose for coding on this
computer, with no outside calls for model lists or updates. When it is not, Atlara Code starts with
the providers you set up in it: paste an Atlara API key from [cloud.atlara.ai](https://cloud.atlara.ai)
for Atlara Cloud, or use another provider's key.

## Features

- **Open Atlara Code:** `Ctrl+Esc` / `Cmd+Esc` opens it in a split terminal, or focuses the one
  already open.
- **New session:** `Ctrl+Shift+Esc` / `Cmd+Shift+Esc`, or the button at the top right of an editor,
  starts another Atlara Code tab.
- **Point at code:** `Ctrl+Alt+K` / `Cmd+Option+K` inserts the current file, and the selected lines,
  as a reference such as `@src/app.ts#37-42`.
- **Plan first:** every change starts as a plan you can read, edit and approve before a file is
  touched.

## Settings

| Setting                     | What it does                                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `atlaraCode.useLocalModels` | On (default): when the Atlara app is running, start on its local coding model. Off: start with the providers you set up.      |
| `atlaraCode.model`          | A local model to use instead of Atlara's choice, for example `qwen3.5:9b`.                                                    |
| `atlaraCode.cliPath`        | Path to the Atlara Code agent, if it is not found on its own (`atlara-code` on PATH, then the one in the Atlara Code app).    |

## Privacy

With a local model, your code and prompts go to the model on your computer. With a cloud model,
they go to that model's provider. The agent can also search and read web pages when it decides to.

## Support

Report problems at [github.com/Atlara/atlara-code/issues](https://github.com/Atlara/atlara-code/issues).

## License

Apache License 2.0. Atlara Code is based on [OpenCode](https://github.com/anomalyco/opencode) (MIT);
its copyright notice is kept in `LICENSE-OPENCODE`. This extension started from OpenCode's VS Code
extension.

## Development

1. `code sdks/vscode` - open the `sdks/vscode` folder in VS Code, not the repository root.
2. `npm install` in `sdks/vscode`.
3. Press `F5` to start a VS Code window with the extension loaded.
4. `npm run vsix` builds `atlara-code.vsix`.
5. `npm test` runs the tests in VS Code (`VSCODE_PATH` uses an installed VS Code instead of
   downloading one; `ATLARA_CODE_CLI` also checks the terminal the extension opens).

Releases go through `.github/workflows/vscode-extension.yml` (see the comment at its top).
