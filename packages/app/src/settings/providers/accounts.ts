import type { ConnectionInfo, IntegrationInfo } from "@opencode/client/promise"

export type ProviderAccount = Extract<ConnectionInfo, { type: "credential" }>

export function providerAccounts(integration: IntegrationInfo | undefined) {
  return (
    integration?.connections.filter((connection): connection is ProviderAccount => connection.type === "credential") ??
    []
  )
}

export function activeProviderAccount(integration: IntegrationInfo | undefined) {
  return providerAccounts(integration)[0]
}

/**
 * ATLARA: what Home's account line shows: `text` is the account's name, or undefined for "Sign up".
 * A server that just started lists Atlara Cloud only once its plugin has loaded, so a list without it says nothing about
 * the account: keep the name the line showed before, or show nothing.
 */
export function accountLine(
  integrations: ReadonlyArray<IntegrationInfo> | undefined,
  previous: { readonly text?: string } | undefined,
): { readonly text?: string } | undefined {
  const cloud = integrations?.find((item) => item.id === "atlara-cloud")
  if (!cloud) return previous?.text ? previous : undefined
  const text = activeProviderAccount(cloud)?.label
  // Connections made before 0.1.22 carry a workspace of the person's own name.
  const [person, workspace] = text?.split(" · ") ?? []
  return { text: person && person === workspace ? `${person} · Personal workspace` : text }
}

/**
 * ATLARA: one sign-in covers Atlara's models on this computer and in the cloud, so the list shows one Atlara. Without an
 * account the models on this computer (from the Atlara app) keep their own row.
 */
export const oneAtlara = <T extends { readonly id: string }>(items: readonly T[]) =>
  items.some((item) => item.id === "atlara-cloud") ? items.filter((item) => item.id !== "atlara") : [...items]
