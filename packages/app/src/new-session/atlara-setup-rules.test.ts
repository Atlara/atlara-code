import { describe, expect, test } from "bun:test"
import { hasLittleRoom, modelName, syncedBy } from "./atlara-setup-rules"

describe("Atlara first launch", () => {
  test("notices synced folders", () => {
    expect(syncedBy("C:\\Users\\a\\OneDrive\\Documents\\app")).toBe("OneDrive")
    expect(syncedBy("C:\\Users\\a\\OneDrive - Contoso\\app")).toBe("OneDrive")
    expect(syncedBy("/Users/a/Dropbox (Personal)/app")).toBe("Dropbox")
  })

  test("leaves other folders alone", () => {
    expect(syncedBy("C:\\Users\\a\\AtlaraCode\\practice")).toBeUndefined()
    expect(syncedBy("/home/a/code/onedrive-client")).toBeUndefined()
  })

  test("warns about a small window only when it is known", () => {
    expect(hasLittleRoom(8_192)).toBe(true)
    expect(hasLittleRoom(137_216)).toBe(false)
    expect(hasLittleRoom(undefined)).toBe(false)
  })

  test("reads a model id as a name", () => {
    expect(modelName("qwen3.5:2b-q4_K_M")).toBe("Qwen3.5 2B")
    expect(modelName("ministral-3:3b-instruct-2512-q8_0")).toBe("Ministral 3 3B")
    expect(modelName("gemma4:e4b")).toBe("Gemma4 E4B")
    expect(modelName("llamacpp:4dbf5cc07b7e")).toBe("llamacpp:4dbf5cc07b7e")
    expect(modelName("hf.co/org/model:7b")).toBe("hf.co/org/model:7b")
  })
})
