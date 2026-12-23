import * as vscode from "vscode"
import { DOWNLOAD_ATLARA, DOWNLOAD_CODE, chooseLocalModel, findCli, localEnvironment, localProfile } from "./atlara"

const TERMINAL_NAME = "Atlara Code"

export function activate(context: vscode.ExtensionContext) {
  const openNewTerminalDisposable = vscode.commands.registerCommand("atlaraCode.openNewTerminal", async () => {
    await openTerminal()
  })

  const openTerminalDisposable = vscode.commands.registerCommand("atlaraCode.openTerminal", async () => {
    // An Atlara Code terminal already exists => focus it
    const existingTerminal = vscode.window.terminals.find((t) => t.name === TERMINAL_NAME)
    if (existingTerminal) {
      existingTerminal.show()
      return
    }

    await openTerminal()
  })

  const addFilepathDisposable = vscode.commands.registerCommand("atlaraCode.addFilepathToTerminal", async () => {
    const fileRef = getActiveFile()
    if (!fileRef) {
      return
    }

    const terminal = vscode.window.activeTerminal
    if (!terminal) {
      return
    }

    if (terminal.name === TERMINAL_NAME) {
      terminal.sendText(fileRef, false)
      terminal.show()
    }
  })

  context.subscriptions.push(openNewTerminalDisposable, openTerminalDisposable, addFilepathDisposable)

  async function openTerminal() {
    const config = vscode.workspace.getConfiguration("atlaraCode")
    const cli = findCli(config.get<string>("cliPath"))
    if (!cli) {
      const action = await vscode.window.showErrorMessage(
        "Atlara Code is not installed on this computer. Install the Atlara Code app, then try again " +
          "(or set atlaraCode.cliPath to the agent's path).",
        "Download Atlara Code",
      )
      if (action) {await vscode.env.openExternal(vscode.Uri.parse(DOWNLOAD_CODE))}
      return
    }

    // ATLARA: with the Atlara app running, start on the model it chose for coding on this computer.
    let env: Record<string, string> = {}
    let args = ""
    if (config.get<boolean>("useLocalModels", true)) {
      const choice = await chooseLocalModel(config.get<string>("model"))
      if (choice) {
        env = localEnvironment(choice, localProfile(cli, context.extensionPath))
        // A private server: the shared background service may be running with other settings.
        args = " --standalone"
        if (!choice.model) {
          void vscode.window
            .showWarningMessage(
              "Atlara is running, but no local model that can use tools is installed. Download one in the Atlara app.",
              "Open Atlara",
            )
            .then((action) => action && vscode.env.openExternal(vscode.Uri.parse(DOWNLOAD_ATLARA)))
        }
      }
    }

    // Create a new terminal in split screen
    const terminal = vscode.window.createTerminal({
      name: TERMINAL_NAME,
      iconPath: {
        light: vscode.Uri.file(context.asAbsolutePath("images/button-dark.svg")),
        dark: vscode.Uri.file(context.asAbsolutePath("images/button-light.svg")),
      },
      location: {
        viewColumn: vscode.ViewColumn.Beside,
        preserveFocus: false,
      },
      env: {
        ...env,
        OPENCODE_CALLER: "vscode",
      },
    })

    terminal.show()
    terminal.sendText(`${quote(cli)}${args}`)
  }

  function getActiveFile() {
    const activeEditor = vscode.window.activeTextEditor
    if (!activeEditor) {
      return
    }

    const document = activeEditor.document
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri)
    if (!workspaceFolder) {
      return
    }

    // Get the relative path from workspace root
    const relativePath = vscode.workspace.asRelativePath(document.uri)
    let filepathWithAt = `@${relativePath}`

    // Check if there's a selection and add line numbers
    const selection = activeEditor.selection
    if (!selection.isEmpty) {
      // Convert to 1-based line numbers
      const startLine = selection.start.line + 1
      const endLine = selection.end.line + 1

      if (startLine === endLine) {
        // Single line selection
        filepathWithAt += `#${startLine}`
      } else {
        // Multi-line selection
        filepathWithAt += `#${startLine}-${endLine}`
      }
    }

    return filepathWithAt
  }
}

/**
 * The agent's path as a command for the user's default shell. Paths with spaces ("Atlara Code.app") need
 * quoting, and PowerShell, Windows' default, runs a quoted path only after the call operator `&`.
 */
function quote(file: string): string {
  if (!/[\s'"&()]/u.test(file)) {return file}
  if (process.platform === "win32") {
    const shell = (vscode.env.shell ?? "").toLowerCase()
    if (shell.endsWith("cmd.exe")) {return `"${file}"`}
    if (shell.includes("bash") || shell.includes("wsl")) {return `'${file.replace(/'/gu, `'\\''`)}'`}
    return `& '${file.replace(/'/gu, "''")}'`
  }
  return `'${file.replace(/'/gu, `'\\''`)}'`
}

// This method is called when your extension is deactivated
export function deactivate() {}
