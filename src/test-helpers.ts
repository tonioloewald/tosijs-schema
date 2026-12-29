// Shared test fixtures. Not shipped (not re-exported from index.ts) and kept
// out of the coverage table by bunfig.toml.
import type { PredicateEvaluator } from './schema'

/**
 * `{ strict: false }` samples arrays and dictionaries of 194+ items, stepping
 * by floor(length / 97) (see `validate`). In a 500-item list index 3 is never
 * sampled, so a bad value there passes a sample and must fail the default.
 * Use it to prove that the full check reaches a code path.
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

/** number keys that all land in one place in Node's table: V8's hash, undone */
export const clashing = (n: number): number[] => {
  const inverse = (m: number) => [1, 2, 3, 4, 5].reduce((x) => Math.imul(x, 2 - Math.imul(m, x)), m)
  const unshift = (h: number, by: number) => {
    let x = h
    for (let done = by; done < 32; done += by) x = h ^ (x >>> by)
    return x
  }
  const keys: number[] = []
  for (let i = 1; keys.length < n; i++) {
    let h = unshift(i << 14, 16)
    h = unshift(Math.imul(h, inverse(2057)), 4)
    h = unshift(Math.imul(h, inverse(5)), 12)
    h = Math.imul(h + 1, inverse(32767))
    if (h > 0) keys.push(h)
  }
  return keys
}
