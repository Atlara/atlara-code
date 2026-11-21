// ATLARA: OpenCode's own paid services (OpenCode Console / Zen, OpenCode Go) are not offered in Atlara Code.
// Atlara on this computer is the default; any other model provider can still be connected. The local profile
// also refuses them on the server (`disabled_providers` in atlara/opencode.local.json).
export const HIDDEN_PROVIDERS: ReadonlySet<string> = new Set(["opencode", "opencode-go"])

export const offered = (ids: readonly string[]): string[] => ids.filter((id) => !HIDDEN_PROVIDERS.has(id))
