// ATLARA: model ids as people read them. Atlara's catalogue and the models on this computer only have ids, such as
// "anthropic/claude-opus-5-6" or "qwen3.5:2b-q4_K_M".

const SPELLING: Readonly<Record<string, string>> = {
  deepseek: "DeepSeek",
  minimax: "MiniMax",
  gpt: "GPT",
  glm: "GLM",
  lfm: "LFM",
  oss: "OSS",
  nvidia: "NVIDIA",
}

const SIZE = /^e?\d+(?:\.\d+)?[bm]$/iu
const FILE_FORMAT = /^(latest$|q\d|bf16|fp16|f16|int\d|mlx)/iu

function word(text: string) {
  const known = SPELLING[text.toLowerCase()]
  if (known) return known
  if (SIZE.test(text)) return text.toUpperCase()
  // An id that already uses capitals is spelled the way its maker does.
  return /[A-Z]/u.test(text) ? text : text.charAt(0).toUpperCase() + text.slice(1)
}

/** "claude-opus-5-6" as "Claude Opus 5.6". An id that would lose what tells it apart stays as it is. */
export function readableModelName(id: string) {
  if (id.startsWith("hf.co/")) return id
  const [base = "", tag = "", ...rest] = id.slice(id.lastIndexOf("/") + 1).split(":")
  if (!base || rest.length > 0) return id
  // A version written with a dash ("5-6") reads as "5.6"; longer numbers are dates.
  const name = base
    .replace(/(?<=(?:^|[-_])\d{1,2})-(?=\d{1,2}(?:[-_]|$))/gu, ".")
    .split(/[-_\s]+/u)
    .filter(Boolean)
    .map(word)
    .join(" ")
  if (!tag || FILE_FORMAT.test(tag)) return name
  const size = tag.split("-")[0] ?? ""
  if (SIZE.test(size) || /^[a-z]+$/iu.test(tag)) return `${name} ${word(size)}`
  return id
}

/** Readable names for a list of ids. Two that would read the same keep their ids. */
export function readableModelNames(ids: ReadonlyArray<string>) {
  const names = ids.map((id) => readableModelName(id))
  return new Map(
    ids.map((id, index) => [id, names.filter((name) => name === names[index]).length > 1 ? id : names[index]!]),
  )
}

/** "gemma4:12b" for "gemma4:12b-it-qat": the copies of one model differ in size, not in how well they work. */
export const plainCopy = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/^([^:]+:[^-]+)-.*$/u, "$1")
