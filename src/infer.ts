/**
 * Derive a JSON Schema from example data (data → schema, the runtime inverse
 * of `Infer<S>`'s schema → type). Structure only, open by default.
 *
 * Tree-shakeable by design: this module's only runtime import is the tiny
 * shared `./formats` (the format predicates it shares with the validator, so a
 * sniffed format can never reject its own sample). It never imports the
 * builder/validator/contract, so `import { inferSchema } from 'tosijs-schema'`
 * (or the `tosijs-schema/infer` subpath) stays ~1.9kB.
 */
import type { JSONSchema } from './schema.js'
import { FORMAT_VALIDATORS } from './formats.js'

export interface InferOptions {
  /**
   * Sniff string `format` (`date-time`, `date`, `email`, `uri`). Off by
   * default. When on, a format is emitted only if EVERY non-null value at
   * that position matches it — never a majority vote (a sample's near-misses
   * are the domain's edge cases).
   */
  formats?: boolean
  /**
   * Propose `enum` for low-cardinality string/number fields. Off by default.
   * `true` uses the defaults below; an object tunes them. A field becomes an
   * enum only if it has ≤ `maxDistinct` distinct values AND those values
   * repeat enough that `coverage` (1 − distinct/samples) ≥ `minCoverage` —
   * otherwise a 3-row fixture turns an id column into an enum of three ids.
   */
  enums?: boolean | { maxDistinct?: number; minCoverage?: number }
  /**
   * Cap how many array elements are unified. Unset = sample everything (the
   * default; the whole point is not to miss a key that's absent from row 0).
   * When set and the input exceeds it, `onTruncate` fires — inference never
   * silently reads "everything" when it didn't.
   */
  sampleSize?: number
  /** Called (once per truncated array) when `sampleSize` drops elements. */
  onTruncate?: (info: { path: string; sampled: number; total: number }) => void
  /**
   * Stamp the root of the result with `$inferred: true`, so a consumer can
   * tell an *observed* schema from an *authored* one — the same `{ type:
   * 'integer' }` means "a sample looked like this" vs "someone promised
   * this", and a reader (agent, form editor, gate) must not mistake one for
   * the other. On by default; set `false` for a clean schema to hand-edit
   * (promoting an inferred schema to a declared one = dropping the marker).
   */
  marker?: boolean
}

const ENUM_DEFAULTS = { maxDistinct: 12, minCoverage: 0.5 }

// The formats worth auto-sniffing, checked with the VALIDATOR's own predicate
// (from ./formats) — never a looser copy. That guarantees a sniffed format is
// a subset of the enforced one, so an inferred schema can't reject its own
// sample, and every emitted format is one agentContract will accept.
// `date` before `date-time` so a date-only string wins the more specific match
const SNIFF_FORMATS = ['date', 'date-time', 'email', 'uri'] as const

const scalarType = (v: unknown): string => {
  if (v === null) return 'null'
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number'
  return typeof v // 'string' | 'boolean'
}

const hasHole = (a: unknown[]): boolean => {
  for (let i = 0; i < a.length; i++) if (a[i] === undefined && !(i in a)) return true
  return false
}

/**
 * Add an array's items to `into`, one `undefined` standing for all its blanks,
 * which are alike to a schema. An array can claim 4 billion items and hold
 * none, so after a million blanks the rest is read by key instead, but only if
 * 100 random looks find nothing: listing the keys of a fuller array takes far
 * longer than counting, and enough memory to end the process.
 */
function addItems(from: unknown[], into: unknown[]): void {
  const { length } = from
  let blanks = 0
  for (let i = 0, ask = 1e6; i < length; i++) {
    if (from[i] !== undefined) into.push(from[i])
    else if (++blanks === ask) {
      ask *= 2
      let looks = 100
      while (looks && !(i + Math.floor(Math.random() * (length - i)) in from)) looks--
      if (looks) continue
      for (const k of Object.getOwnPropertyNames(from)) {
        const at = +k
        if (at > i && at < length && String(at >>> 0) === k) into.push(from[at])
      }
      break
    }
  }
  if (blanks) into.push(undefined)
}

/**
 * Collapse a list of same-position values into one schema, unifying across
 * ALL of them. Recurses through objects (union of keys, presence decides
 * `required`) and arrays (unify all items).
 */
function unify(values: unknown[], opts: InferOptions, path: string): JSONSchema {
  // undefined can't appear in JSON, but in-memory JS data has it — treat it
  // as nullish (a value can be missing here), never as a `type: 'undefined'`
  const nonNull = values.filter((v) => v !== null && v !== undefined)
  const hasNull = nonNull.length < values.length

  if (nonNull.length === 0) {
    // nothing concrete to describe. undefined needs a schema that also
    // accepts undefined ({} — typeless — does); pure null gets `type: null`
    return values.some((v) => v === undefined) || values.length === 0
      ? {}
      : { type: 'null' }
  }

  // partition by KIND — objects, arrays, and scalars are structurally
  // different and can't share one `type` node cleanly
  const objects = nonNull.filter(
    (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
  ) as Record<string, unknown>[]
  const arrays = nonNull.filter(Array.isArray) as unknown[][]
  const scalars = nonNull.filter(
    (v) => typeof v !== 'object' || v === null
  )

  const kinds: JSONSchema[] = []
  if (objects.length) kinds.push(unifyObjects(objects, opts, path))
  if (arrays.length) kinds.push(unifyArrayValues(arrays, opts, path))
  if (scalars.length) kinds.push(scalarSchema(scalars, opts))

  // one kind → that schema (nullable via its own type); more than one →
  // anyOf, so a value of each kind validates against its own branch (this is
  // what keeps the roundtrip guarantee on heterogeneous same-position data)
  if (kinds.length === 1) return withNull(kinds[0]!, hasNull)
  // `['null']` is the form that accepts undefined as well
  const type = values.includes(undefined) ? ['null'] : 'null'
  const branches = hasNull ? [...kinds, { type } as JSONSchema] : kinds
  return { anyOf: branches }
}

/** a scalar-only union: `type` (single or array) plus opt-in enum/format */
function scalarSchema(scalars: unknown[], opts: InferOptions): JSONSchema {
  const seen = new Set<string>()
  for (const v of scalars) seen.add(scalarType(v))
  const types = Array.from(seen).sort()
  const schema: JSONSchema = {}
  if (types.length === 1) schema.type = types[0]
  else if (types.length > 1) schema.type = types
  const enumValues = enumFor(scalars, types, opts)
  if (enumValues) schema.enum = enumValues
  else applyFormat(schema, scalars, types, opts) // format only without an enum
  return schema
}

function withNull(schema: JSONSchema, hasNull: boolean): JSONSchema {
  if (!hasNull) return schema
  if (schema.type !== undefined) {
    const arr = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!arr.includes('null')) schema.type = [...arr, 'null'].sort()
  }
  // an enum folds null into itself too, else the null value fails its own enum
  if (Array.isArray(schema.enum) && !schema.enum.includes(null)) {
    schema.enum = [...schema.enum, null]
  }
  return schema
}

function unifyObjects(
  objs: Record<string, unknown>[],
  opts: InferOptions,
  path: string
): JSONSchema {
  // union of keys, sorted so output is deterministic regardless of the
  // per-row key order the sample happened to have. Not a Set: Node's takes
  // quadratic time over some ordinary names, such as ids that are multiples of
  // 65,536 (board #6061).
  const names = Object.create(null)
  for (const o of objs) for (const k of Object.keys(o)) names[k] = true
  const keys = Object.keys(names).sort()
  const properties: [string, JSONSchema][] = []
  const required: string[] = []
  for (const k of keys) {
    const present = objs.filter((o) =>
      Object.prototype.hasOwnProperty.call(o, k)
    )
    properties.push([
      k,
      unify(
        present.map((o) => o[k]),
        opts,
        path ? `${path}.${k}` : k
      ),
    ])
    if (present.length === objs.length) required.push(k) // in every element
  }
  // OPEN by default: an inferred schema describes a sample, not a contract —
  // closing it would make filter() strip fields that happened not to appear
  return {
    type: 'object',
    // not by assignment, which would lose a key named '__proto__'
    properties: Object.fromEntries(properties),
    required,
    additionalProperties: true,
  }
}

function unifyArrayValues(
  arrays: unknown[][],
  opts: InferOptions,
  path: string
): JSONSchema {
  const total = arrays.reduce((n, a) => n + a.length, 0)
  let items: unknown[] = []
  if (opts.sampleSize !== undefined && total > opts.sampleSize) {
    // bound the copy to sampleSize — don't flatten a huge array just to
    // slice it away (total is counted from lengths, no copy)
    for (const a of arrays) {
      for (const el of a) {
        items.push(el)
        if (items.length >= opts.sampleSize) break
      }
      if (items.length >= opts.sampleSize) break
    }
    opts.onTruncate?.({ path: path || '(root)', sampled: items.length, total })
  } else {
    if (arrays.some(hasHole)) for (const a of arrays) addItems(a, items)
    else items = arrays.flat()
  }
  if (items.length === 0) return { type: 'array' }
  return { type: 'array', items: unify(items, opts, `${path}[]`) }
}

/** the enum values to emit for a homogeneous string/number field, or null */
function enumFor(
  nonNull: unknown[],
  types: string[],
  opts: InferOptions
): unknown[] | null {
  if (!opts.enums || nonNull.length === 0) return null
  const numeric =
    types.length > 0 && types.every((t) => t === 'integer' || t === 'number')
  const stringy = types.length === 1 && types[0] === 'string'
  if (!numeric && !stringy) return null
  const cfg =
    opts.enums === true ? ENUM_DEFAULTS : { ...ENUM_DEFAULTS, ...opts.enums }
  const seen = new Set<unknown>()
  for (const v of nonNull) if (seen.add(v).size > cfg.maxDistinct) return null
  const distinct = Array.from(seen)
  const coverage = 1 - distinct.length / nonNull.length
  if (coverage < cfg.minCoverage) return null
  return numeric
    ? (distinct as number[]).slice().sort((a, b) => a - b)
    : (distinct as string[]).slice().sort()
}

function applyFormat(
  schema: JSONSchema,
  nonNull: unknown[],
  types: string[],
  opts: InferOptions
): void {
  if (!opts.formats || !(types.length === 1 && types[0] === 'string')) return
  const strings = nonNull as string[]
  if (strings.length === 0) return
  // check with the validator's OWN predicate (shared via ./formats), so a
  // sniffed format is always enforceable and never rejects the sample
  for (const fmt of SNIFF_FORMATS) {
    const test = FORMAT_VALIDATORS[fmt]!
    if (strings.every(test)) {
      schema.format = fmt
      return
    }
  }
}

/**
 * Derive a JSON Schema from a sample of data. Structure only — never infers
 * `minimum`/`maxLength`/etc. from observed ranges (a sample's extremes are not
 * the domain's). Objects are OPEN (`additionalProperties: true`): the schema
 * describes a sample, not a contract. Total on empty/degenerate input.
 *
 * The output is plain, editable JSON Schema — the workflow is "infer, then
 * refine". Guarantee: `validate(sample, inferSchema(sample))` is always true.
 *
 * @example
 * inferSchema([{ id: 1, tag: 'a' }, { id: 2 }])
 * // { type: 'array', items: {
 * //     type: 'object',
 * //     properties: { id: { type: 'integer' }, tag: { type: 'string' } },
 * //     required: ['id'],            // tag absent from row 2 → optional
 * //     additionalProperties: true } }
 */
export function inferSchema(
  sample: unknown,
  opts: InferOptions = {}
): JSONSchema {
  const schema = unify([sample], opts, '')
  // stamp the ROOT (not every node — the whole artifact is inferred) so it's
  // never mistaken for an authored contract. `$inferred` is a pure annotation:
  // validate ignores it and agentContract allows it through.
  if (opts.marker !== false) schema.$inferred = true
  return schema
}
