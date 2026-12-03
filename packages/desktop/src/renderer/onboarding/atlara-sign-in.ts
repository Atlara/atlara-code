// ATLARA: runs "Connect in browser" for the first launch: starts the sign-in on the server, opens the page and
// waits until the developer has pressed Allow there. The server does the exchange and stores the key; this
// window never sees it.

const CLOUD = { integrationID: "atlara-cloud", methodID: "browser" }

type Attempt = { integrationID: string; attemptID: string }

export type SignInApi = {
  connect(input: typeof CLOUD): Promise<{ data: { attemptID: string; url: string } }>
  status(input: Attempt): Promise<{ data: { status: "pending" | "complete" | "failed" | "expired"; message?: string } }>
  cancel(input: Attempt): Promise<unknown>
}

/** Resolves once connected, or once `signal` aborts (which cancels the attempt). Rejects with the reason. */
export async function signInInBrowser(api: SignInApi, open: (url: string) => void, signal: AbortSignal, every = 1_000) {
  const started = (await api.connect(CLOUD)).data
  const attempt = { integrationID: CLOUD.integrationID, attemptID: started.attemptID }
  const cancel = () => void api.cancel(attempt).catch(() => undefined)
  if (signal.aborted) return cancel()
  signal.addEventListener("abort", cancel, { once: true })
  open(started.url)
  while (!signal.aborted) {
    const result = (await api.status(attempt)).data
    if (result.status === "complete") return
    if (result.status === "expired") throw new Error("The sign-in timed out. Connect in browser again.")
    if (result.status === "failed") throw new Error(result.message || "The sign-in did not finish.")
    await new Promise((resolve) => setTimeout(resolve, every))
  }
}
