import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { feedText, writeFeed } from "./update-feed"

test("the feed names the file, its SHA-512 and size, as electron-updater reads them", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "feed-"))
  const file = path.join(dir, "atlara-code-desktop-win-x64.exe")
  await writeFile(file, "installer bytes")
  const out = path.join(dir, "latest.yml")
  await writeFeed("0.1.4", file, out, new Date("2026-12-02T10:00:00Z"))
  const sha512 = createHash("sha512").update("installer bytes").digest("base64")
  expect(await readFile(out, "utf8")).toBe(
    [
      "version: 0.1.4",
      "files:",
      "  - url: atlara-code-desktop-win-x64.exe",
      `    sha512: ${sha512}`,
      "    size: 15",
      "path: atlara-code-desktop-win-x64.exe",
      `sha512: ${sha512}`,
      "releaseDate: '2026-12-02T10:00:00.000Z'",
      "",
    ].join("\n"),
  )
})

test("refuses something that is not a version", async () => {
  await expect(writeFeed("v0.1.4", "missing", "out")).rejects.toThrow("Not a version")
})

test("uses only the file's name, so it resolves against the feed's address", () => {
  const text = feedText({ version: "1.0.0", file: "/tmp/x/atlara-code-desktop-mac-arm64.zip", sha512: "s", size: 1, date: new Date(0) })
  expect(text).toContain("  - url: atlara-code-desktop-mac-arm64.zip\n")
  expect(text).not.toContain("/tmp/")
})
