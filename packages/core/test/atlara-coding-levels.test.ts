import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { AtlaraCodingLevels } from "../src/atlara-coding-levels.js"

test("the levels of the last connection count when the catalogue cannot be read", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "atlara-levels-"))
  const file = path.join(folder, "levels.json")
  await writeFile(file, JSON.stringify({ "small:3b": 0, "mid:4b": 1, odd: "x" }))
  AtlaraCodingLevels.use(undefined)
  expect(AtlaraCodingLevels.settled()).toBe(true)
  await AtlaraCodingLevels.load(file)
  await rm(folder, { recursive: true, force: true })
  expect(AtlaraCodingLevels.current()).toEqual({ "small:3b": 0, "mid:4b": 1 })
  expect(AtlaraCodingLevels.enoughHere("small:3b-it-qat")).toBe(false)
  expect(AtlaraCodingLevels.enoughHere("mid:4b")).toBe(true)
  expect(AtlaraCodingLevels.enoughHere("their-own:7b")).toBe(true)
})
