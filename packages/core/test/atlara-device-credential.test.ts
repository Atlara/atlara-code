// ATLARA: the Atlara app's device credential (dev-ng-...) stays out of whatever Atlara Code starts, while
// Atlara Cloud keeps using it. Every value here is fake.
import { afterEach, describe, expect, test } from "bun:test"
import path from "path"
import { Effect, Scope } from "effect"
import { Credential } from "@opencode/core/credential"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Bus } from "@opencode/core/bus"
import { Integration } from "@opencode/core/integration"
import { Session } from "@opencode/core/session"
import { SessionEnvironment } from "@opencode/core/session/environment"
import { DeviceCredential } from "@opencode/util/atlara-device-credential"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { withEnv } from "./fixture/env"
import { tmpdir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const device = "dev-ng-FAKE-0000"
const own = "sk-ng-FAKE-0000"
const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Integration.node, Credential.node, Bus.node, SessionEnvironment.node])),
)

afterEach(() => DeviceCredential.reset())

async function start(key: string) {
  await using directory = await tmpdir()
  const parent = Bun.spawn(
    [process.execPath, path.join(import.meta.dir, "fixture/device-credential-parent.ts"), directory.path],
    {
      cwd: path.join(import.meta.dir, ".."),
      env: { ...process.env, ATLARA_API_KEY: key },
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const [output, error, code] = await Promise.all([
    new Response(parent.stdout).text(),
    new Response(parent.stderr).text(),
    parent.exited,
  ])
  if (code !== 0) throw new Error(`fixture exited with ${code}: ${error}`)
  return JSON.parse(output.trim().split("\n").at(-1)!) as {
    children: Record<string, string>
    own: string | null
    server: Record<string, string>
  }
}

describe("Atlara device credential", () => {
  test("no program started by the process receives it, and the process and its server still have it", async () => {
    const result = await start(device)
    expect(Object.entries(result.children).filter(([, seen]) => seen !== "none")).toEqual([])
    expect(result.own).toBe(device)
    expect(result.server).toEqual({ ATLARA_API_KEY: device })
  }, 60_000)

  test("a developer's own key is left in the environment", async () => {
    const result = await start(own)
    expect(Object.entries(result.children).filter(([, seen]) => seen !== own)).toEqual([])
    expect(result.own).toBe(own)
    expect(result.server).toEqual({})
  }, 60_000)

  it.effect("Atlara Cloud's environment connection still resolves to it", () =>
    withEnv({ ATLARA_API_KEY: device }, () =>
      Effect.gen(function* () {
        DeviceCredential.take()
        expect(process.env.ATLARA_API_KEY).toBeUndefined()
        const integrations = yield* Integration.Service
        const id = Integration.ID.make("atlara-cloud")
        yield* integrations
          .transform((editor) =>
            editor.method.update({ integrationID: id, method: { type: "env", names: ["ATLARA_API_KEY"] } }),
          )
          .pipe(Scope.provide(yield* Scope.Scope))
        const connection = yield* integrations.connection.active(id)
        expect(connection).toEqual({ type: "env", name: "ATLARA_API_KEY" })
        expect(yield* integrations.connection.resolve(connection!)).toEqual(
          Credential.Key.make({ type: "key", key: device }),
        )
      }),
    ),
  )

  it.effect("an environment a client forwards to a session cannot bring it back", () =>
    Effect.gen(function* () {
      const environments = yield* SessionEnvironment.Service
      const first = Session.ID.make("ses_credential_device")
      const second = Session.ID.make("ses_credential_own")
      yield* environments.set(first, { PATH: "/bin", ATLARA_API_KEY: device })
      yield* environments.set(second, { ATLARA_API_KEY: own })
      expect(yield* environments.get(first)).toEqual({ PATH: "/bin" })
      expect(yield* environments.get(second)).toEqual({ ATLARA_API_KEY: own })
    }),
  )

  test("is removed under any spelling of the name, and hidden from native spawns once taken", async () => {
    const spelled: Record<string, string> = { Atlara_Api_Key: device, OTHER: device }
    expect(DeviceCredential.without(spelled)).toEqual({ OTHER: device })
    expect(DeviceCredential.forNative({ PATH: "/bin" })).toEqual({ PATH: "/bin" })
    await Effect.runPromise(withEnv({ ATLARA_API_KEY: device }, () => Effect.sync(() => DeviceCredential.take())))
    await Effect.runPromise(
      withEnv({ ATLARA_API_KEY: undefined }, () =>
        Effect.sync(() => {
          expect(DeviceCredential.forNative({ PATH: "/bin" })).toEqual({ PATH: "/bin", ATLARA_API_KEY: "" })
          expect(DeviceCredential.forNative({ ATLARA_API_KEY: own })).toEqual({ ATLARA_API_KEY: own })
          // A key of the developer's own set since comes first, and is the server's too.
          process.env.ATLARA_API_KEY = own
          expect(DeviceCredential.key()).toBe(own)
          expect(DeviceCredential.forServer()).toEqual({})
        }),
      ),
    )
  })
})
