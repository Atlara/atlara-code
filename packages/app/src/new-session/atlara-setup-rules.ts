// ATLARA: the pure rules behind the two-step first launch (atlara-setup-dialog.tsx).

/** A window under this leaves a coding agent little room: its instructions and tools take a large part of it. */
export const LITTLE_ROOM_TOKENS = 16_384

export const hasLittleRoom = (window: number | undefined) =>
  window !== undefined && window > 0 && window < LITTLE_ROOM_TOKENS

/** The sync service whose folder `directory` is in, going by the folder names those services create. */
export function syncedBy(directory: string): "OneDrive" | "Dropbox" | undefined {
  const parts = directory.split(/[\\/]+/u)
  if (parts.some((part) => /^OneDrive($| - )/iu.test(part))) return "OneDrive"
  if (parts.some((part) => /^Dropbox($| \()/iu.test(part))) return "Dropbox"
  return undefined
}
