// ATLARA: the one-time "By continuing, you agree to our privacy policy and terms of service" screen. The answer
// is kept per install; changing the version in the key asks everyone again when the documents change in a way
// that needs it.

export const ATLARA_PRIVACY_URL = "https://atlara.ai/privacy"
export const ATLARA_TERMS_URL = "https://atlara.ai/terms"
export const ATLARA_TERMS_KEY = "atlara.terms-accepted.v1"

type Store = Pick<Storage, "getItem" | "setItem">

export function termsAccepted(store: Store) {
  return store.getItem(ATLARA_TERMS_KEY) === "1"
}

export function acceptTerms(store: Store) {
  store.setItem(ATLARA_TERMS_KEY, "1")
}
