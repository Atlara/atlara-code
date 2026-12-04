// Stands in for the standalone server: records what it was started with, reports ready, waits for its owner.
await Bun.write(process.env.CREDENTIAL_REPORT!, process.env.ATLARA_API_KEY ?? "none")
console.log(JSON.stringify({ url: "http://127.0.0.1:1" }))
await Bun.stdin.text()
