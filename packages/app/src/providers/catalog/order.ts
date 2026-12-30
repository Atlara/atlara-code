import { offered } from "./hidden"

export const popularProviders = offered([
  // ATLARA: Atlara Cloud first, then the plans people already pay for (ChatGPT, Claude through Claude Code)
  "atlara-cloud",
  "openai",
  "claude-agent",
  "opencode-go",
  "opencode",
  "github-copilot",
  "anthropic",
  "google",
  "openrouter",
  "vercel",
]) // ATLARA: OpenCode's own services are not offered
