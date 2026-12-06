// ATLARA: whether this computer is too modest for local models to feel good (kept free of Electron for tests).
// Under 16 GB of memory and no dedicated NVIDIA card: setup then leads with signing up for free Atlara Cloud credits
// instead of downloading the Atlara app. It only changes what the first-launch screen emphasises; nothing is blocked.

const GIB = 1024 ** 3

// A 16 GB computer reports about 15.5 to 15.9 GiB once the system takes its share, so the line sits below that.
const LOW_END_BELOW_GIB = 15

export function isLowEnd(input: {
  readonly platform: string
  readonly arch: string
  readonly totalMemory: number
  readonly discreteGpu: boolean
}): boolean {
  // Apple silicon shares one fast memory pool; it is judged by memory alone, at a lower bar.
  if (input.platform === "darwin" && input.arch === "arm64") return input.totalMemory < 12 * GIB
  return input.totalMemory < LOW_END_BELOW_GIB * GIB && !input.discreteGpu
}
