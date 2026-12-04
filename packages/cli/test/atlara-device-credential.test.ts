// ATLARA: a CLI takes the Atlara app's device credential out of its environment and must still hand it to the
// server it starts, or Atlara Cloud stops working there. The value is fake.
import { expect, test } from "bun:test"
import path from "node:path"
import { Effect } from "effect"
import { DeviceCredential } from "@opencode/util/atlara-device-credential"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { ServiceConfig } from "../src/services/service-config"
import { Standalone } from "../src/services/standalone"
import { Global } from "@opencode/util/global"
import { NodeFileSystem } from "@effect/platform-node"

const device = "dev-ng-FAKE-0000"

test("the server this CLI starts gets the device credential, standalone or as the background service", async () => {
  await using directory = await tmpdir("opencode-cli-credential-")
  const report = path.join(directory.path, "seen")
  const previous = { key: process.env.ATLARA_API_KEY, report: process.env.CREDENTIAL_REPORT }
  process.env.ATLARA_API_KEY = device
  process.env.CREDENTIAL_REPORT = report
  try {
    DeviceCredential.take()
    expect(process.env.ATLARA_API_KEY).toBeUndefined()

    await Effect.runPromise(
      Effect.scoped(
        Standalone.start({
          command: [process.execPath, path.join(import.meta.dir, "fixture/device-credential-server.ts")],
        }),
      ),
    )
    expect(await Bun.file(report).text()).toBe(device)

    const options = await Effect.runPromise(
      ServiceConfig.options().pipe(
        Effect.provide(Global.layerWith({ config: directory.path, state: directory.path })),
        Effect.provide(NodeFileSystem.layer),
      ),
    )
    expect(options.env).toEqual({ ATLARA_API_KEY: device })
  } finally {
    DeviceCredential.reset()
    if (previous.key === undefined) delete process.env.ATLARA_API_KEY
    else process.env.ATLARA_API_KEY = previous.key
    if (previous.report === undefined) delete process.env.CREDENTIAL_REPORT
    else process.env.CREDENTIAL_REPORT = previous.report
  }
}, 30_000)
