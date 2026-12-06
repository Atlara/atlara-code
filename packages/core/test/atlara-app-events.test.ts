// ATLARA: what Atlara Code reports about a connected account, and the ways to switch it off.
import { expect, test } from "bun:test"
import { AtlaraAppEventsPlugin as Events } from "@opencode/core/plugin/atlara-app-events"

const GIB = 1024 ** 3

test("is on unless the developer switches it off", () => {
  expect(Events.enabled({})).toBe(true)
  expect(Events.enabled({ ATLARA_TELEMETRY: "off" })).toBe(false)
  expect(Events.enabled({ ATLARA_TELEMETRY: "OFF" })).toBe(false)
  expect(Events.enabled({ ATLARA_TELEMETRY: "0" })).toBe(false)
  expect(Events.enabled({ DO_NOT_TRACK: "1" })).toBe(false)
  expect(Events.enabled({ ATLARA_TELEMETRY: "on", DO_NOT_TRACK: "0" })).toBe(true)
})

test("reports memory as a range, never an exact size", () => {
  expect(Events.ramBucket(7.7 * GIB)).toBe("le8")
  expect(Events.ramBucket(16 * GIB)).toBe("le16")
  expect(Events.ramBucket(31.9 * GIB)).toBe("le32")
  expect(Events.ramBucket(64 * GIB)).toBe("le64")
  expect(Events.ramBucket(128 * GIB)).toBe("gt64")
})

test("marks GPU memory of 24 GB and more as high-end", () => {
  expect(Events.vramBucket(0)).toBe("none")
  expect(Events.vramBucket(8 * 1024)).toBe("le8")
  expect(Events.vramBucket(16 * 1024)).toBe("le16")
  expect(Events.vramBucket(24 * 1024)).toBe("le24")
  expect(Events.vramBucket(48 * 1024)).toBe("gt24")
})

test("takes the largest card from nvidia-smi output", () => {
  expect(Events.largestGpuMemory("24564\n8192\n")).toBe(24564)
  expect(Events.largestGpuMemory("")).toBeUndefined()
  expect(Events.largestGpuMemory("not a number")).toBeUndefined()
})

test("describes a Windows PC with an NVIDIA card", () => {
  expect(Events.hardware({ platform: "win32", arch: "x64", totalMemory: 64 * GIB, gpuMemoryMiB: 24564 })).toEqual({
    os: "windows",
    arch: "x86_64",
    ram_bucket: "le64",
    gpu_class: "discrete",
    vram_bucket: "gt24",
  })
})

test("counts three quarters of an Apple silicon Mac's memory as GPU memory", () => {
  const mac = Events.hardware({ platform: "darwin", arch: "arm64", totalMemory: 64 * GIB, gpuMemoryMiB: undefined })
  expect(mac).toMatchObject({ os: "macos", gpu_class: "integrated", vram_bucket: "gt24" })
  expect(Events.hardware({ platform: "darwin", arch: "arm64", totalMemory: 16 * GIB, gpuMemoryMiB: undefined }).vram_bucket).toBe("le16")
})

test("calls an unmeasured GPU unknown, not none", () => {
  expect(Events.hardware({ platform: "linux", arch: "x64", totalMemory: 16 * GIB, gpuMemoryMiB: undefined })).toMatchObject({
    gpu_class: "unknown",
    vram_bucket: "",
  })
})

test("sends only to Atlara's fixed address", () => {
  expect(Events.ENDPOINT).toBe("https://api.atlara.ai/v1/app-events")
})
