// ATLARA: CODE-30. Moving a service file into place survives Windows' transient EPERM/EBUSY and never leaves a temp file.
import { NodeServices } from "@effect/platform-node"
import { expect } from "bun:test"
import { Effect, FileSystem, PlatformError, Schedule } from "effect"
import path from "node:path"
import { replaceFile } from "../src/util/replace-file"
import { it } from "../../core/test/lib/effect"

const fast = Schedule.spaced("1 millis").pipe(Schedule.upTo({ duration: "200 millis" }))

// The real file system, except that rename fails with `tag` for the first `failures` calls.
const flakyRename = (failures: number, tag: "PermissionDenied" | "Busy" | "NotFound") =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const calls = { count: 0 }
    const flaky: FileSystem.FileSystem = {
      ...fs,
      // Lazy like the real rename, so each retry is a new call.
      rename: (from, to) =>
        Effect.suspend(() => {
          calls.count++
          if (calls.count <= failures)
            return Effect.fail(
              PlatformError.systemError({ _tag: tag, module: "FileSystem", method: "rename", pathOrDescriptor: from }),
            )
          return fs.rename(from, to)
        }),
    }
    return { fs, flaky, calls }
  })

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "atlara-replace-file-" })
  const file = path.join(root, "service-atlara.json")
  const temp = file + ".contender.tmp"
  yield* fs.writeFileString(file, "old")
  yield* fs.writeFileString(temp, "new")
  return { file, temp }
})

it.live("a rename that Windows refuses for a while still lands", () =>
  Effect.gen(function* () {
    const { file, temp } = yield* setup
    const { fs, flaky, calls } = yield* flakyRename(5, "PermissionDenied")
    yield* replaceFile(temp, file, { schedule: fast }).pipe(Effect.provideService(FileSystem.FileSystem, flaky))
    expect(calls.count).toBe(6)
    expect(yield* fs.readFileString(file)).toBe("new")
    expect(yield* fs.exists(temp)).toBe(false)
  }).pipe(Effect.provide(NodeServices.layer)),
)

it.live("a busy target is retried too", () =>
  Effect.gen(function* () {
    const { file, temp } = yield* setup
    const { fs, flaky } = yield* flakyRename(2, "Busy")
    yield* replaceFile(temp, file, { schedule: fast }).pipe(Effect.provideService(FileSystem.FileSystem, flaky))
    expect(yield* fs.readFileString(file)).toBe("new")
  }).pipe(Effect.provide(NodeServices.layer)),
)

it.live("a rename that never succeeds fails and removes its temp file", () =>
  Effect.gen(function* () {
    const { file, temp } = yield* setup
    const { fs, flaky } = yield* flakyRename(Number.MAX_SAFE_INTEGER, "PermissionDenied")
    const exit = yield* replaceFile(temp, file, { schedule: fast }).pipe(
      Effect.provideService(FileSystem.FileSystem, flaky),
      Effect.exit,
    )
    expect(exit._tag).toBe("Failure")
    expect(yield* fs.exists(temp)).toBe(false)
    expect(yield* fs.readFileString(file)).toBe("old")
  }).pipe(Effect.provide(NodeServices.layer)),
)

it.live("other errors are not retried", () =>
  Effect.gen(function* () {
    const { file, temp } = yield* setup
    const { flaky, calls } = yield* flakyRename(1, "NotFound")
    const exit = yield* replaceFile(temp, file, { schedule: fast }).pipe(
      Effect.provideService(FileSystem.FileSystem, flaky),
      Effect.exit,
    )
    expect(exit._tag).toBe("Failure")
    expect(calls.count).toBe(1)
  }).pipe(Effect.provide(NodeServices.layer)),
)
