import { defineConfig } from "@vscode/test-cli"

export default defineConfig({
  files: "out/test/**/*.test.js",
  // Asking the Atlara app which model to use takes a few seconds.
  mocha: { timeout: 20_000 },
  // VSCODE_PATH: test against an installed VS Code (Code.exe) instead of downloading one.
  ...(process.env.VSCODE_PATH ? { useInstallation: { fromPath: process.env.VSCODE_PATH } } : {}),
})
