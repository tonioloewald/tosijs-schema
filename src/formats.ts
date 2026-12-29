/**
 * String `format` predicates — the ONE source of truth shared by the
 * validator (`schema.ts`) and the inference sniffers (`infer.ts`). Keeping
 * them here (a tiny, dependency-free module) guarantees a sniffed format is
 * always a subset of the enforced one, so an inferred schema can never reject
 * its own sample — and keeps the `tosijs-schema/infer` subpath from dragging
 * in the validator.
 */
export const RX_EMOJI_ATOM = '\\p{Extended_Pictographic}'

// RFC 3339 full-date (`YYYY-MM-DD`), calendar-valid incl. day-in-month, so a
// value we accept is one Ajv/ajv-formats and other conforming validators also
// accept — inferred/authored schemas must travel out of this library intact.
// Regex + day table hoisted to module scope (this runs per value on the
// date/date-time hot path — same discipline as PATTERN_CACHE below).
const RX_FULL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const isFullDate = (v: string): boolean => {
  const m = RX_FULL_DATE.exec(v)
  if (!m) return false
  const y = +m[1]!,
    mo = +m[2]!,
    d = +m[3]!
  if (mo < 1 || mo > 12 || d < 1) return false
  const max =
    mo === 2 && y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
      ? 29
      : DAYS_IN_MONTH[mo - 1]!
  return d <= max
}

const RX_DATE_TIME =
  /^(\d{4}-\d{2}-\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/

// made on first use, so an engine without \p{…} can still load the library
let rxEmoji: RegExp | undefined

// A host with non-ASCII letters (or `xn--`, or %-escapes that may hide some) is
// put through Unicode's rules for names, and those take quadratic time: 64,000
// Chinese characters took Node 1.5 s, and 64,000 combining marks took Bun 1 s.
// A name is 253 characters at most, so a longer one that needs those rules is
// refused. Plain ASCII hosts are cheap at any length, and left alone. The parser
// drops tabs and newlines wherever they are, so this must too. `file:///name`
// has no host: only what follows two slashes is one. And it has no user name,
// so all of `file://name@x/` is the host.
const RX_HOST = /^[\0- ]*(?:(?:https?|wss?|ftp):[/\\]*|(file):[/\\]{2})([^/\\?#]*)/i
const canHoldName = (v: string): boolean => {
  if (v.length <= 253) return true
  const [, file, authority] = RX_HOST.exec(v.replace(/[\t\n\r]/g, '')) ?? []
  if (!authority) return true
  const host = file ? authority : authority.slice(authority.lastIndexOf('@') + 1).replace(/:\d*$/, '')
  return host.length <= 253 || !/[^\0-\x7f]|%|xn--/i.test(host)
}

/**
 * Did it throw because the stack was full? That says nothing about what was being
 * checked, so it must not count as a "no". (`InternalError: too much recursion`
 * is Firefox's.) Not a regular expression, which Node may not survive just then.
 */
export const outOfStack = (e: any): boolean => {
  const why = e?.message
  return typeof why === 'string' && (why.includes('call stack') || why.includes('recursion'))
}

export const FORMAT_VALIDATORS: Record<string, (v: string) => boolean> = {
  // no prototype: `format: 'toString'` is an unknown format, not a method
  __proto__: null as never,
  // Hand-rolled rather than a regex: the obvious `/^\S+@\S+\.\S+$/` is
  // QUADRATIC, because `\S` matches both `@` and `.` so a non-matching value
  // makes the two runs enumerate every split point. Measured on the shipped
  // build: 123ms at 20KB, 1.1s at 60KB, 5.6s at 120KB, ~76s at 480KB — and it
  // needs no control over the SCHEMA, only over the value of an ordinary
  // declared email field, reachable through `validate`, `agentContract.check`,
  // `M.func` and the `/infer` subpath. `s.email` emits no `maxLength`, so the
  // length guard never fires. This scan is linear and ACCEPT-SET IDENTICAL to
  // the old regex — differential-tested over all 2,441,406 strings of length
  // <=9 from {a, @, ., space, tab}: zero mismatches.
  email: (v: string) => {
    if (/\s/.test(v)) return false
    const at = v.indexOf('@', 1)
    if (at === -1) return false
    const dot = v.indexOf('.', at + 2)
    return dot !== -1 && dot < v.length - 1
  },
  uuid: (v) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
  uri: (v) => {
    if (!canHoldName(v)) return false
    // not URL.canParse: on Node 20 to 22 it starts to refuse hosts such as
    // `münchen.de` once it has been called a few thousand times
    try {
      new URL(v)
      return true
    } catch (e) {
      if (outOfStack(e)) throw e
      return false
    }
  },
  ipv4: (v) =>
    /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/.test(
      v
    ),
  date: isFullDate,
  // RFC 3339 date-time: full-date "T" time with seconds and a Z/offset.
  // NOT `!isNaN(Date.parse(v))` — that accepted `2020-01-01`, `2020-01-01 10:00`,
  // `Jan 1 2020`, none of which are RFC 3339, producing schemas other tools reject.
  'date-time': (v) => {
    const m = RX_DATE_TIME.exec(v)
    if (!m || !isFullDate(m[1]!)) return false
    const hh = +m[2]!,
      mm = +m[3]!,
      ss = +m[4]!
    // offset groups are undefined after a `Z`: that is +00:00
    const oh = +(m[6] ?? 0),
      om = +(m[7] ?? 0)
    if (hh > 23 || mm > 59 || oh > 23 || om > 59) return false
    if (ss <= 59) return true
    // a leap second (`:60`) is legal only at 23:59 UTC, whatever the local
    // time reads, matching ajv-formats. (+ a day so the remainder stays >= 0)
    const offset = (oh * 60 + om) * (m[5] === '-' ? -1 : 1)
    return ss === 60 && (hh * 60 + mm - offset + 1440) % 1440 === 1439
  },
  emoji: (v) => (rxEmoji ??= new RegExp(RX_EMOJI_ATOM, 'u')).test(v),
}

/** the formats `validate` actually enforces (and thus that inference may emit) */
export const ENFORCED_FORMATS: ReadonlySet<string> = new Set(
  Object.keys(FORMAT_VALIDATORS)
)
