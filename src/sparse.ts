/**
 * Reading arrays that are nearly all holes. Shared by `./schema` (validate and
 * filter) and `./infer`, and tiny, so the `/infer` subpath stays small. Don't
 * write this check again elsewhere: each new version of it has forgotten a case
 * that then took gigabytes (1.16.1 and 1.16.4 reviews).
 */

// An array can claim a length of 4 billion and hold nothing (a few bytes by
// structured clone). Counting through that takes a minute or more; reading it
// by key takes nothing. But listing the keys makes a string per item held, so
// on a nearly full array it costs far more than counting, and enough memory to
// end the process. `heldIndexes` lists only when that is clearly the cheaper
// way, and otherwise says to keep counting. Callers ask at the 100th blank and
// each time the blanks double, having read `held` items by index `at`.
export const FIRST_ASK = 100
export const heldIndexes = (
  v: any[], at: number, held: number,
  list: (o: any) => string[] = Object.getOwnPropertyNames // counted: by the caller, who gets as many numbers back
): number[] | undefined => {
  const len = v.length
  const left = len - at
  if (held * 32 > left) return
  // All holes at 100 random places: under about 5% full. Random, so that a
  // sender can't fill just the places that would be looked at.
  let keys: string[]
  try {
    // free: 100 looks, and the caller charges for them
    for (let n = 0; n < 100; n++) {
      const i = at + Math.floor(Math.random() * left)
      if (v[i] !== undefined || Object.prototype.hasOwnProperty.call(v, i)) return
    }
    keys = list(v)
  } catch {
    return // more than the engine can list, or a Proxy that won't say
  }
  // own properties, non-enumerable ones included (unless `list` is `Object.keys`), as for objects
  const found: number[] = []
  // counted: by the caller
  for (const k of keys) {
    const i = Number(k)
    if (i >= 0 && i < len && Number.isInteger(i) && String(i) === k) found.push(i)
  }
  return found
}
