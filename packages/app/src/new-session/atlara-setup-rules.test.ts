import { describe, expect, test } from "bun:test"
import { hasLittleRoom, syncedBy } from "./atlara-setup-rules"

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
})
