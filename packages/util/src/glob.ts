import { glob, type GlobOptionsWithFileTypesFalse } from "glob"
import { minimatch } from "minimatch"

export namespace Glob {
  export interface Options {
    cwd?: string
    absolute?: boolean
    include?: "file" | "all"
    dot?: boolean
    symlink?: boolean
    ignore?: string[]
    /** How many folders below `cwd` to look; unlimited when unset. */
    maxDepth?: number
    /** Stops the scan (it then fails) when aborted. */
    signal?: AbortSignal
  }

  function toGlobOptions(options: Options): GlobOptionsWithFileTypesFalse {
    return {
      cwd: options.cwd,
      absolute: options.absolute,
      dot: options.dot,
      follow: options.symlink ?? false,
      nodir: options.include !== "all",
      ignore: options.ignore,
      ...(options.maxDepth !== undefined ? { maxDepth: options.maxDepth } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    }
  }

  export async function scan(pattern: string, options: Options = {}): Promise<string[]> {
    return glob(pattern, toGlobOptions(options))
  }

  export function match(pattern: string, filepath: string, options: { dot?: boolean } = {}): boolean {
    return minimatch(filepath, pattern, { dot: options.dot ?? true })
  }
}
