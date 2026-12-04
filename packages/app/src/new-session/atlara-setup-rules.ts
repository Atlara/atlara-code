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

/** "qwen3.5:2b-q4_K_M" as "Qwen3.5 2B". An id that does not read as family:size stays as it is. */
export function modelName(id: string) {
  const [family, tag, ...rest] = id.split(":")
  const size = /^(e?\d+(?:\.\d+)?[bm])(?:$|-)/iu.exec(tag ?? "")?.[1]
  if (!family || !size || rest.length > 0 || family.includes("/")) return id
  const name = family.replaceAll("-", " ")
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${size.toUpperCase()}`
}
