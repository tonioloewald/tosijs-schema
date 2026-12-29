/**
 * The work budget (v1.17.0, board #6055), and everything that has to be counted
 * with care. Not exported from the package.
 *
 * Every public call counts its work in steps as the work is done, and running
 * out is a failure. A step is about one value put to one schema node, 5 to
 * 40 ns. Whatever loops, lists or recurses says so to `work`. counted.test.ts
 * reads the source, and wants a note on every loop: how it is counted, or why
 * it needn't be.
 */
import { FIRST_ASK, heldIndexes } from './sparse.js'

const BASE = 100_000_000
const PER_VALUE = 2_000
export const RAN_OUT = 'ran out of its work budget'
/** Every `catch` between `work` and `open` must rethrow this. */
export const OUT = new Error(RAN_OUT)

// Module-level, because the checker never awaits. A call made from inside
// another (by a getter or a $predicate evaluator) has its own budget.
const FIXED = {}
let left = Infinity
let source: any = FIXED // the running call's data, which earns it more steps, or FIXED
let counter: Generator<number, number> | undefined // made when the base runs out
let running = false

export interface Interrupted {
  left: number
  source: any
  counter: Generator<number, number> | undefined
}
/**
 * Start a call's own budget: a fixed number of steps, or the built-in one, which
 * grows with `data`. Give what it returns to `close`. Neither calls anything, so
 * neither can stop halfway when the stack is nearly full.
 */
export const open = (data: any, budget: number | undefined): Interrupted | undefined => {
  const outer = running ? { left, source, counter } : undefined
  running = true
  left = budget ?? BASE
  source = budget == null ? data : FIXED
  counter = undefined
  return outer
}
/** End it, whatever happened (`finally`), and go on with the one it interrupted. */
export const close = (outer: Interrupted | undefined): void => {
  running = outer !== undefined
  left = outer ? outer.left : Infinity
  source = outer ? outer.source : FIXED
  counter = outer ? outer.counter : undefined
}

export const work = (steps: number): void => {
  left -= steps
  // Written so that NaN runs out. So does a negative count, which would add
  // steps: a schema can hold `{ "length": -1e300 }` where a list belongs.
  if (!(left >= 0 && steps >= 0)) refill(steps)
}
const refill = (steps: number): void => {
  if (!(steps >= 0)) left = NaN
  // counted: what it counts, it earns
  while (!(left >= 0)) {
    if (source === FIXED || left !== left) throw OUT
    const more = (counter ??= countValues(source)).next().value
    if (!more) throw OUT
    left += more * PER_VALUE
  }
}

// Counts the values in the data a thousand at a time, and only once the base
// budget is spent, so what a schema never looks at is not walked for nothing.
// Each object counts once. What only claims to be large earns nothing.
function* countValues(root: any): Generator<number, number> {
  const seen = new Set<any>([root])
  const todo = [root]
  let n = 1
  // counted: each value earns steps
  for (let at = 0; at < todo.length; at++) {
    const o = todo[at]
    if (o === null || typeof o !== 'object') continue
    if (ArrayBuffer.isView(o)) {
      n += o.byteLength >>> 3
      continue
    }
    try {
      // counted: each key earns steps
      let keys: ArrayLike<string | number> | undefined = Array.isArray(o) ? undefined : Object.keys(o)
      let holes = 0
      let ask = FIRST_ASK
      // counted: each item earns steps, and an array that is mostly holes is read by key
      for (let i = 0; i < (keys ?? o).length; i++) {
        // not o[key], which could run a getter
        const own = Object.getOwnPropertyDescriptor(o, keys ? keys[i]! : i)
        if (!own) {
          if (keys || ++holes !== ask) continue
          ask *= 2
          // counted: each index earns steps. Object.keys isn't slow over chosen indexes
          const held = heldIndexes(o, i + 1, i + 1 - holes, Object.keys)?.filter((k) => k > i)
          if (held) {
            keys = held
            i = -1
          }
          continue
        }
        const v = own.value
        if (v !== null && typeof v === 'object' && !seen.has(v)) {
          seen.add(v)
          todo.push(v)
        }
        if (++n >= 1000) {
          yield n
          n = 0
        }
      }
    } catch {} // a Proxy that won't say
  }
  yield n
  return 0
}

/** `Object.keys`, counted. Ask it before copying an object with `...`, which is slow in the same way as `ownKeys`. */
export const keysOf = (o: any): string[] => {
  chargeItems(o)
  const keys = Object.keys(o) // counted: next line
  work(keys.length)
  chargeCollisions(keys)
  return keys
}

/**
 * Own string keys of a DATA value, including NON-ENUMERABLE ones, counted.
 *
 * `for..in` + `hasOwn` sees only *enumerable* own properties, so a
 * non-enumerable own property was invisible to `additionalProperties: false`
 * (it passed as though absent), invisible to `additionalProperties: <schema>`
 * (never validated against anything), and uncounted by `min/maxProperties`.
 * That is a fail-open: the check returned `true` having not looked.
 * `JSON.parse` never produces such a property, but a live JS object can, and
 * `agentContract` judges live objects (`proposal.proposed`), which is where it
 * mattered. Prototype keys stay excluded.
 */
export const ownKeys = (o: any): string[] => {
  chargeItems(o)
  const keys = Object.getOwnPropertyNames(o) // counted: next line
  work(keys.length)
  chargeCollisions(keys)
  return keys
}

// A typed array and a String object have a key per item, which take 100 to
// 200 ns each to list, and they say how many before the call that lists them.
const chargeItems = (o: any): void => {
  if (ArrayBuffer.isView(o) || isStringObject(o)) work((o as Uint8Array).length * 8 || 0) // a DataView has none
}
const isStringObject = (o: any): boolean => {
  try {
    return o instanceof String
  } catch {
    return false // a Proxy that won't say
  }
}

const FEW = 256
/**
 * On Node, `getOwnPropertyNames` and `{ ...copies }` take quadratic time over
 * number keys that share a hash, and a sender can choose such keys: 0.8 s for
 * 16,000. Charge for every pair that meets, so a message can't hold many such
 * objects. `ownKeys` does it after the listing, so it can't stop a single huge
 * one: that takes a listing by `Object.keys` first, and slowed 20,000 ordinary rows keyed by id by 33% on
 * Node and 59% on Bun (board #6104).
 *
 * Only an array index is hashed as a number: `2026-01-01` and `3fa9` are text.
 */
export const chargeCollisions = (keys: ArrayLike<string | number>): void => {
  if (keys.length <= FEW) return
  // indexes are always listed before other keys: find where they end
  let indexes = 0
  let end = keys.length
  // free: halves the range each time
  while (indexes < end) {
    const mid = (indexes + end) >>> 1
    const n = +keys[mid]!
    if (n < 4294967295 && String(n >>> 0) === String(keys[mid])) indexes = mid + 1
    else end = mid
  }
  if (indexes <= FEW) return
  let size = 1
  // free: at most 32 times
  while (size < indexes) size *= 2
  const met = new Uint32Array(size)
  let pairs = 0
  // counted: the caller charged for each key
  for (let i = 0; i < indexes; i++) pairs += met[hashOf(+keys[i]!) & (size - 1)]!++
  work(pairs)
}

// V8's hashes for numbers: ComputeUnseededHash up to 2^31, ComputeLongHash (of
// the 64 bits of the double, here in two halves) above it. Were an engine to use
// others, this would only stop seeing the collisions.
const DOUBLE = new Float64Array(1)
const HALVES = new Uint32Array(DOUBLE.buffer)
export const hashOf = (n: number): number => {
  if (n < 2147483648) {
    let h = ~n + (n << 15)
    h ^= h >>> 12
    h += h << 2
    h ^= h >>> 4
    h = Math.imul(h, 2057)
    return h ^ (h >>> 16)
  }
  DOUBLE[0] = n
  let low = HALVES[0]! | 0
  let high = HALVES[1]! | 0
  const times = (by: number, plus: number) => {
    const product = (low >>> 0) * by + plus
    high = (Math.imul(high, by) + Math.floor(product / 4294967296)) | 0
    low = product | 0
  }
  times(262143, -1)
  low ^= (low >>> 31) | (high << 1)
  high ^= high >>> 31
  times(21, 0)
  low ^= (low >>> 11) | (high << 21)
  high ^= high >>> 11
  times(65, 0)
  return low ^ ((low >>> 22) | (high << 10))
}

const LONG = 64
/** `a === b`, counted: two long strings of one length are compared character by character. */
export const same = (a: any, b: any): boolean => {
  if (typeof a === 'string' && a.length >= LONG && typeof b === 'string' && a.length === b.length) work(a.length >>> 4)
  return a === b
}
/** `list.includes(v)`, counted. */
export const listed = (list: any[], v: any): boolean => {
  if (typeof v !== 'string' || v.length < LONG) {
    work(list.length >>> 3)
    return list.includes(v) // counted: line above
  }
  work(list.length)
  // counted: line above
  for (const x of list) if (same(v, x)) return true
  return false
}

/**
 * A number that a schema gives as a limit. JSON can put a list there, and
 * comparing with one writes it out as text, for every value. So a list or an
 * object gives `refuse`, the limit that nothing meets. A string still counts as
 * its number.
 */
export const limit = (x: any, refuse: number): number => (typeof x === 'number' ? x : oddLimit(x, refuse))
const oddLimit = (x: any, refuse: number): number => {
  if (typeof x === 'string') work(x.length >>> 2)
  else if (typeof x === 'symbol' || typeof x === 'function' || (x !== null && typeof x === 'object')) return refuse
  return Number(x)
}

// A `pattern` is compiled once: the validator meets the same schema node for
// every item of a list. Keyed by the pattern itself, one map per flag, since
// building a key would copy the pattern each time. Emptied when it holds 2,000
// patterns or 2 MB of them, so a stream of schemas can't grow it.
//
// Only what compiled is kept, NEVER a failure: a good pattern also throws when
// the stack is nearly full, and remembering that made it refuse everything until
// the process ended (the second 1.17.0 review). A failure is charged for instead.
const PATTERNS: Map<string, RegExp>[] = [new Map(), new Map()]
let patternsHeld = 0
/** what a throw costs, in steps: 2 to 8 us on Node, ten times less on Bun */
export const THROWN = 200
/** Does the pattern match? `null`: it isn't a valid regular expression. */
export const matches = (pattern: unknown, emoji: boolean, v: string): boolean | null => {
  if (pattern instanceof RegExp) pattern = pattern.source
  if (typeof pattern !== 'string') return null
  const known = PATTERNS[emoji ? 1 : 0]!
  let re = known.get(pattern)
  work(((pattern.length + v.length) >>> 4) + (re === undefined ? 100 + pattern.length : 0))
  try {
    if (re === undefined) {
      re = new RegExp(pattern, emoji ? 'u' : '') // counted: line above the `try`
      patternsHeld += 1000 + pattern.length
      if (patternsHeld > 2_000_000) {
        PATTERNS[0]!.clear()
        PATTERNS[1]!.clear()
        patternsHeld = 1000 + pattern.length
      }
      known.set(pattern, re)
    }
    return re.test(v) // counted: the same, bar a pattern that backtracks (documented)
  } catch {
    work(THROWN + pattern.length) // the message holds the whole pattern
    return null
  }
}
