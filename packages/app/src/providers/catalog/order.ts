import { offered } from "./hidden"

export const popularProviders = offered([
  "atlara-cloud", // ATLARA: first
  "opencode-go",
  "opencode",
  "anthropic",
  "github-copilot",
  "openai",
  "google",
  "openrouter",
  "vercel",
]) // ATLARA: OpenCode's own services are not offered
