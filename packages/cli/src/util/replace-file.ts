// ATLARA: moves a freshly written temp file over its target, the last step of every atomic write of the service files.
//
// On Windows a rename onto a file fails with EPERM/EBUSY while another process holds the target or the temp file open:
// the desktop app and a second service contender read the registration every poll, and antivirus scans new files. Those
// holds last up to seconds, so 20 tries 10 ms apart (200 ms) were not enough: on 2026-12-15 a service gave up, left
// `service-atlara.json.<id>.tmp` behind, exited with an error, and the desktop app failed to start (CODE-30). Retry a
// transient failure for up to 5 seconds with backoff, and remove the temp file if the move still fails.

import { Effect, FileSystem, type PlatformError, Schedule } from "effect"

const transient = new Set(["PermissionDenied", "Busy"])

export function isTransientRenameError(error: PlatformError.PlatformError) {
  return transient.has(error.reason._tag)
}

export const renameRetry = Schedule.min([Schedule.exponential("10 millis"), Schedule.spaced("250 millis")]).pipe(
  Schedule.upTo({ duration: "5 seconds" }),
)

export const replaceFile = Effect.fnUntraced(function* (
  temp: string,
  file: string,
  options: { readonly schedule?: Schedule.Schedule<unknown, PlatformError.PlatformError> } = {},
) {
  const fs = yield* FileSystem.FileSystem
  // Suspended so every retry makes a new rename call.
  yield* Effect.suspend(() => fs.rename(temp, file)).pipe(
    Effect.retry({ schedule: options.schedule ?? renameRetry, while: isTransientRenameError }),
    Effect.onError(() => fs.remove(temp, { force: true }).pipe(Effect.ignore)),
  )
})
