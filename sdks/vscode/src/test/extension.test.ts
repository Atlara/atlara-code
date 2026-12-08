// Runs inside VS Code (npm test). Set ATLARA_CODE_CLI to an Atlara Code agent to check the terminal it opens;
// with the Atlara app running, it also checks that the terminal starts on Atlara's local model.
import * as assert from "node:assert"
import * as vscode from "vscode"

const cli = process.env.ATLARA_CODE_CLI

suite("Atlara Code", () => {
  test("registers its commands", async () => {
    await vscode.extensions.getExtension("atlara.atlara-code")?.activate()
    const commands = await vscode.commands.getCommands(true)
    for (const command of ["atlaraCode.openTerminal", "atlaraCode.openNewTerminal", "atlaraCode.addFilepathToTerminal"]) {
      assert.ok(commands.includes(command), command)
    }
  })

  test("opens the agent in a terminal beside the editor", async function () {
    if (!cli) {
      this.skip()
    }
    await vscode.workspace.getConfiguration("atlaraCode").update("cliPath", cli, vscode.ConfigurationTarget.Global)
    await vscode.commands.executeCommand("atlaraCode.openTerminal")
    const terminal = vscode.window.terminals.find((t) => t.name === "Atlara Code")
    assert.ok(terminal, "no Atlara Code terminal")
    const env = (terminal.creationOptions as vscode.TerminalOptions).env ?? {}
    assert.strictEqual(env.OPENCODE_CALLER, "vscode")

    const atlara = await fetch("http://127.0.0.1:27734/v1/models", { signal: AbortSignal.timeout(2_000) }).then(
      (response) => response.ok,
      () => false,
    )
    if (atlara) {
      const content = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? "{}") as { model?: string }
      assert.match(content.model ?? "", /^atlara\//u)
      assert.strictEqual(env.OPENCODE_DISABLE_MODELS_FETCH, "1")
    } else {
      assert.strictEqual(env.OPENCODE_CONFIG_CONTENT, undefined)
    }
    // A second "Open" focuses the same terminal instead of starting another agent.
    await vscode.commands.executeCommand("atlaraCode.openTerminal")
    assert.strictEqual(vscode.window.terminals.filter((t) => t.name === "Atlara Code").length, 1)
  })
})
