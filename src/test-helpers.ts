// Shared test fixtures. Not shipped (not re-exported from index.ts) and kept
// out of the coverage table by bunfig.toml.
import type { PredicateEvaluator } from './schema'

/**
 * Validation samples arrays and dictionaries of 194+ items, stepping by
 * floor(length / 97) (see `validate`). In a 500-item list index 3 is never sampled, so a bad
 * value there passes the default sampled mode and must fail `{ strict: true }`.
 * Use it to prove that strict mode reaches a code path.
 */
export const STRIDE = 97
export const UNSAMPLED_INDEX = 3

export const unsampledBadArray = (bad: unknown = 'bad', length = 500): any[] => {
  const arr: any[] = Array.from({ length }, (_, i) => i)
  arr[UNSAMPLED_INDEX] = bad
  return arr
}

/**
 * A stand-in for tjs-lang's `createPredicateEvaluator()`, for proving the
 * wiring. It reads the two source forms tjs-lang specifies
 * (docs/predicate-source-format.md there): one arrow function, or a cluster of
 * function declarations whose LAST one is the entry. Only `true` accepts, and
 * it never throws. It does not verify, meter or require trust, so it runs
 * sources the real engine refuses.
 */
export const standInEvaluator: PredicateEvaluator = (source, value) => {
  // top-level declarations start their line; a nested one is indented
  const entry = [...source.matchAll(/^function\s+([A-Za-z_$][\w$]*)/gm)].pop()?.[1]
  try {
    const fn = entry
      ? new Function(`${source}\n;return ${entry}`)()
      : new Function(`return (${source.trim().replace(/;+$/, '')}\n)`)()
    return fn(value) === true
  } catch {
    return false
  }
}
