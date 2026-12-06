// ATLARA: the privacy policy and terms are asked once per install.
import { expect, test } from "bun:test"
import { acceptTerms, ATLARA_PRIVACY_URL, ATLARA_TERMS_URL, termsAccepted } from "./atlara-terms"

const memory = () => {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) }
}

test("asks until the terms are accepted, then not again", () => {
  const store = memory()
  expect(termsAccepted(store)).toBe(false)
  acceptTerms(store)
  expect(termsAccepted(store)).toBe(true)
})

test("links the policy and the terms on Atlara's own site", () => {
  expect(ATLARA_PRIVACY_URL).toBe("https://atlara.ai/privacy")
  expect(ATLARA_TERMS_URL).toBe("https://atlara.ai/terms")
})
