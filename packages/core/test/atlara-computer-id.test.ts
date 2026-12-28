import { describe, expect, test } from "bun:test"
import { AtlaraComputerID } from "../src/plugin/atlara-computer-id"

describe("the computer code", () => {
  test("reads the machine id each system prints", () => {
    const windows =
      "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\r\n    MachineGuid    REG_SZ    0A1B2C3D-0000-1111-2222-333344445555\r\n"
    expect(AtlaraComputerID.parse("win32", windows)).toBe("0a1b2c3d-0000-1111-2222-333344445555")
    const mac = '    "IOPlatformUUID" = "0A1B2C3D-0000-1111-2222-333344445555"\n'
    expect(AtlaraComputerID.parse("darwin", mac)).toBe("0a1b2c3d-0000-1111-2222-333344445555")
    expect(AtlaraComputerID.parse("linux", "0123456789abcdef0123456789abcdef\n")).toBe(
      "0123456789abcdef0123456789abcdef",
    )
  })

  test("nothing readable gives no code", () => {
    for (const platform of ["win32", "darwin", "linux"]) expect(AtlaraComputerID.parse(platform, "")).toBeUndefined()
    expect(AtlaraComputerID.parse("linux", "uninitialized")).toBeUndefined()
  })

  test("the code is a hash that does not contain the id", () => {
    const code = AtlaraComputerID.hash("0123456789abcdef0123456789abcdef")
    expect(code).toMatch(/^[0-9a-f]{64}$/)
    expect(code).not.toContain("0123456789abcdef")
  })
})
