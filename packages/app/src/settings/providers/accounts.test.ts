import { expect, test } from "bun:test"
import type { IntegrationInfo } from "@opencode/client/promise"
import { accountLine, oneAtlara, activeProviderAccount, providerAccounts } from "./accounts"

const integration = (connections: IntegrationInfo["connections"]): IntegrationInfo => ({
  id: "openai",
  name: "OpenAI",
  methods: [],
  connections,
})

test("provider accounts keep the server's active-first credential order and ignore environment keys", () => {
  const value = integration([
    { type: "credential", id: "cred_work", label: "Work", method: "key" },
    { type: "env", name: "OPENAI_API_KEY" },
    { type: "credential", id: "cred_personal", label: "Personal", method: "oauth" },
  ])

  expect(providerAccounts(value)).toEqual([
    { type: "credential", id: "cred_work", label: "Work", method: "key" },
    { type: "credential", id: "cred_personal", label: "Personal", method: "oauth" },
  ])
  expect(activeProviderAccount(value)).toEqual({ type: "credential", id: "cred_work", label: "Work", method: "key" })

  const env = integration([{ type: "env", name: "OPENAI_API_KEY" }])
  expect(providerAccounts(env)).toEqual([])
  expect(activeProviderAccount(env)).toBeUndefined()
  expect(providerAccounts(undefined)).toEqual([])
})

test("Home's account line offers sign-up only once Atlara Cloud is listed without an account", () => {
  const cloud = (connections: IntegrationInfo["connections"]) => ({ ...integration(connections), id: "atlara-cloud" })
  const account = { type: "credential", id: "cred_1", label: "Ada", method: "oauth" } as const

  expect(accountLine(undefined, undefined)).toBeUndefined()
  // A server that just started: Atlara Cloud is not listed yet.
  expect(accountLine([integration([])], undefined)).toBeUndefined()
  expect(accountLine([], { text: "Ada" })).toEqual({ text: "Ada" })
  // A sign-up line from before is not kept either: the account is unknown again.
  expect(accountLine([], { text: undefined })).toBeUndefined()
  expect(accountLine([cloud([account])], undefined)).toEqual({ text: "Ada" })
  expect(accountLine([cloud([{ ...account, label: "Ada · Ada" }])], undefined)).toEqual({
    text: "Ada · Personal workspace",
  })
  // Really signed out.
  expect(accountLine([cloud([])], { text: "Ada" })).toEqual({ text: undefined })
})

test("one Atlara covers this computer and the cloud once there is an account", () => {
  const ids = (...list: string[]) => oneAtlara(list.map((id) => ({ id }))).map((item) => item.id)
  expect(ids("atlara", "openai", "atlara-cloud")).toEqual(["openai", "atlara-cloud"])
  expect(ids("atlara", "openai")).toEqual(["atlara", "openai"])
})
