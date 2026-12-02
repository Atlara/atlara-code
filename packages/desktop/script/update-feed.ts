// ATLARA: writes the update feed file electron-updater reads (latest.yml on Windows, latest-mac.yml on macOS) for a
// finished, signed release file. The release workflow attaches it next to the installer, and the installed app finds
// it at https://github.com/Atlara/atlara-code/releases/latest/download/ (electron-builder.config.ts). Written here
// rather than by electron-builder because the Mac app is signed and zipped outside electron-builder, and the Windows
// installer is signed after packing, so only the final file's checksum is right.
//
//   bun script/update-feed.ts <version> <release file> <feed file to write>

import { createHash } from "node:crypto"
import { readFile, stat, writeFile } from "node:fs/promises"
import path from "node:path"

/** The feed's text: the version and the file's name (resolved against the feed's own address), SHA-512 and size. */
export function feedText(input: { version: string; file: string; sha512: string; size: number; date: Date }) {
  const name = path.basename(input.file)
  return [
    `version: ${input.version}`,
    "files:",
    `  - url: ${name}`,
    `    sha512: ${input.sha512}`,
    `    size: ${input.size}`,
    `path: ${name}`,
    `sha512: ${input.sha512}`,
    `releaseDate: '${input.date.toISOString()}'`,
    "",
  ].join("\n")
}

export async function writeFeed(version: string, file: string, out: string, date = new Date()) {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`Not a version: ${version}`)
  const sha512 = createHash("sha512").update(await readFile(file)).digest("base64")
  const { size } = await stat(file)
  await writeFile(out, feedText({ version, file, sha512, size, date }))
}

if (import.meta.main) {
  const [version, file, out] = process.argv.slice(2)
  if (!version || !file || !out) {
    console.error("usage: bun script/update-feed.ts <version> <release file> <feed file>")
    process.exit(1)
  }
  await writeFeed(version, file, out)
  console.log(`wrote ${out} for ${path.basename(file)} ${version}`)
}
