/**
 * Agent-surface contracts: the blessed adapter between a capability-gated
 * write path (e.g. tosijs's agent surface) and this package's `validate`,
 * plus a definition-time lint for the examples-as-tests conventions.
 *
 * The seam is structural — this module depends on nothing outside the
 * package, so the core consuming it can stay zero-dependency.
 */
import {
  validateResolved,
  isBuilder,
  enforcedSubschemas,
  getPredicateEvaluator,
  thrownReason,
  ENFORCED_FORMATS,
  ENFORCED_KEYWORDS,
  type JSONSchema,
  type Base,
  type PredicateScope,
  type Budget,
} from './schema.js'
import { OUT, RAN_OUT, close, keysOf, listed, matches, open, work } from './budget.js'

/**
 * Supplied by the surface when a write lands at or under a contracted root:
 * the root path and the HYPOTHETICAL whole-root value the write would
 * produce. The surface owns path mechanics (clone + apply); the adapter
 * judges only the proposed root value.
 */
export interface ContractProposal {
  root: string
  proposed: any
}

/**
 * The contract seam shape: `check` returns `true` or an `Error` carrying the
 * refusal REASON; `describe` returns the serializable per-root contract
 * (its keys also tell the surface which roots are contracted).
 */
export interface AgentContract {
  /**
   * Judge a write by the WHOLE root it would produce. Validates that root
   * strictly on every call, so cost is O(root size) per call. Send ONE
   * proposal per transaction: N per-path checks of one root cost
   * O(N × root size) to say the same thing N times. Contract fine-grained
   * roots, and reserve `{ strict: false }` for huge roots that are rarely
   * written whole.
   */
  check(path: string, value: any, proposal?: ContractProposal): true | Error
  /**
   * The serializable per-root contract. Its keys are exactly the contracted
   * roots, which is what tells a surface (or a remote peer) what is gated.
   *
   * It deliberately does NOT carry the gate's `unknownPath` posture, so two
   * gates built `'allow'` and `'refuse'` serialize identically — a known gap: a
   * remote reader cannot tell which kind of `true` an uncontracted path will
   * get. Folding it in here was considered and rejected, because this map is
   * keyed by caller-supplied root names and any posture key could COLLIDE with
   * a real root (a root literally named `unknownPath` is legal). Exposing it as
   * a sibling member is the right shape, but adding a required member to this
   * interface breaks anyone who implements or wraps it (see #10's note), so it
   * waits for a minor rather than riding a patch. Until then a surface that
   * needs to advertise its posture knows it — it constructed the gate.
   */
  describe(): Record<string, JSONSchema | boolean>
  /**
   * Every contracted root this write would touch — at it, under it, or ABOVE
   * it (an ancestor write replaces the contracted subtree). Empty means the
   * path touches nothing this gate contracts.
   *
   * Exported because `check()` answers `true` both for "valid write" and for
   * "not my business", so a caller that wants a fail-closed posture over
   * uncontracted paths has to ask this question itself — and the obvious
   * hand-rolled version (`path === root || path.startsWith(root + '.')`) is
   * WRONG: it misses bracket indexing, so `billing_rules[0].resource` reads as
   * uncontracted and skips the gate. That bug is invisible to any test suite
   * written in dotted form. This is the matcher `check()` itself uses, so the
   * two cannot disagree. — asked for in #10
   *
   * **Grammar (1.14.0).** Paths are parsed into segments and compared as
   * segment lists (the grammar is written out above `parsePath` in
   * contract.ts, and in the README). Every spelling of a location is the same
   * location — `app.billing.rate`, `app["billing"].rate`, `["app"].billing.rate`
   * — and a quoted key is one segment, so `app["billing.rate"]` is not under
   * `app.billing`. A selector (`list[id=5]`, `[=key]`) could resolve to any
   * key, so it matches every root it might reach. Through 1.13.0 this was a
   * string-prefix test, and respelling a multi-segment root escaped the gate.
   *
   * Returns a FRESH array each call, safe for the caller to mutate or sort —
   * it is a copy of internal root names, never the gate's own state, so nothing
   * a caller does to it can affect what `check()` enforces. (Decided rather
   * than left implicit: the rest of this module deep-copies obsessively, so the
   * one place handing out an array needed an explicit answer.)
   *
   * Throws `TypeError` on a non-string `path`, and `SyntaxError` on a path
   * outside the grammar: the never-throw guarantee is `check()`'s (it refuses
   * such a write with an `Error` instead), and answering `[]` — "touches no
   * contracted root" — to a question that cannot be evaluated would fail open
   * in the documented `if (affectedRoots(path).length === 0)` posture.
   */
  affectedRoots(path: string): string[]
}

/**
 * THE PATH GRAMMAR. `agentContract` places a write by parsing its path into
 * segments and comparing segment lists, never by string prefix:
 *
 * ```
 * path     := ''                                   the whole state
 *           | first ( '.' key | bracket )*
 * first    := key | bracket
 * key      := one or more characters, none of  .  [  ]
 * bracket  := '[' body ']'          body runs to the FIRST ']'
 * body     := selector              contains '='   → ANY (an element chosen by data)
 *           | digits                [0-9]+         → the key String(Number(digits))
 *           | '"' chars '"'  |  "'" chars "'"      → that key
 *                                   (chars: no quote of either kind, no \)
 * root     := name ( '.' name )*    name: ROOT_SEGMENT
 * ```
 *
 * So `a.b`, `a["b"]`, `a['b']` and `["a"].b` are the same location, and
 * `a["b.c"]` is ONE key, never two levels. `list[0]` and `list.0` are the same
 * element (both reach the key `'0'`); `list.00` is a different key. A selector
 * (`list[id=5]`, or tosijs's key-by-value `[=billing]`) can resolve to anything
 * at runtime, so it matches every segment: a write the gate cannot place
 * touches every root it might reach. Body precedence is in that order, so a
 * quoted body containing `=` is a selector, as tosijs's applier reads it.
 *
 * Anything else is MALFORMED and fails closed: an empty key (`a..b`, `.a`,
 * `a.`), a stray or unclosed bracket, an empty or unrecognized body (`[]`,
 * `[x]`, `[-1]`, `[1abc]`), or a key run straight after `]` (`a[0]b`).
 * `check()` refuses such a write whatever `unknownPath` says, and
 * `affectedRoots()` throws. The parse is one left-to-right pass: linear in
 * the path's length, with no backtracking.
 */
// `NaN` is excluded: tosijs's applier writes the key 'NaN' for ANY
// non-numeric bracket on an array (`list["foo"]` → list.NaN, via parseInt)
const ROOT_SEGMENT = /^(?!NaN$)[A-Za-z_$][\w$-]*$/
const ANY = null
type Segment = string | typeof ANY

/** a path's segments, or why it is malformed */
function parsePath(path: string): Segment[] | string {
  const segs: Segment[] = []
  const n = path.length
  if (n === 0) return segs
  let i = 0
  let needKey = false // just read a '.', so a key must follow
  for (;;) {
    if (path[i] === '[' && !needKey) {
      const close = path.indexOf(']', i + 1)
      if (close < 0) return `unclosed '[' at ${i}`
      const body = path.slice(i + 1, close)
      const q = body[0]
      if (body.includes('=')) segs.push(ANY)
      else if (/^[0-9]+$/.test(body)) segs.push(String(Number(body)))
      else if ((q === '"' || q === "'") && body.length > 1 && body.endsWith(q) && !/['"\\]/.test(body.slice(1, -1))) {
        // no escapes: appliers disagree on them (JSON reads `"\\b"` as a
        // backspace, lodash as `b`), and a disagreement is a bypass
        segs.push(body.slice(1, -1))
      } else return `bracket [${body}] at ${i} holds no index, quoted key or selector`
      i = close + 1
    } else {
      let j = i
      while (j < n && path[j] !== '.' && path[j] !== '[') {
        if (path[j] === ']') return `stray ']' at ${j}`
        j++
      }
      if (j === i) return `empty key at ${i}`
      segs.push(path.slice(i, j))
      i = j
    }
    needKey = false
    if (i === n) return segs
    if (path[i] === '.') {
      needKey = true
      if (++i === n) return `empty key at ${i}`
    } else if (path[i] !== '[') return `expected '.' or '[' at ${i}`
  }
}

/** a builder (`s.object(...)`) or a plain JSON Schema object */
export type SchemaLike = JSONSchema | boolean | Base<any> | Record<string, any>

/**
 * Unwrap a builder to its plain schema — but ONLY an actual builder.
 *
 * This used to be `x?.schema ?? x`, a duck-type that ran BEFORE the
 * construction allowlist, so a plain JSON schema carrying a stray `schema` key
 * was silently replaced by that key's value: `{ type:'object',
 * additionalProperties:false, schema:true }` became the boolean schema `true`,
 * i.e. a restrictive-looking declaration constructed an ACCEPT-ALL gate. That
 * is reachable from the marketed path — schemas received over the wire — and
 * `schema` is not a JSON Schema keyword, so nothing else flagged it.
 *
 * `isBuilder` (shared with schema.ts's `unwrap`) is a fact, not a duck-type:
 * the builder brand, or a callable `validate`, neither of which JSON can carry.
 * A stray `schema` key therefore reaches `unenforced()` and is refused at
 * construction, loudly.
 */
const toPlain = (schema: SchemaLike): JSONSchema | boolean =>
  (isBuilder(schema) ? (schema as any).schema : schema) as JSONSchema

/**
 * Keys that are pure annotations — legal in a gate schema because they
 * advertise no constraint. Everything that is neither here, nor in
 * {@link ENFORCED_KEYWORDS}, nor `x-*` / a recognized `$`-convention is
 * refused at construction: an ALLOWLIST, because a denylist of "known
 * unenforced" keywords cannot catch typos (`minumum`), new spec keywords,
 * or anything else `validate` silently ignores.
 */
const ANNOTATION_KEYWORDS: ReadonlySet<string> = new Set([
  'title',
  'description',
  'default',
  'examples',
  '$counterexamples',
  '$inferred',
  '$schema',
  '$id',
  '$comment',
  'deprecated',
  'readOnly',
  'writeOnly',
])


const isNonPrimitive = (x: any) => x !== null && typeof x === 'object'

/**
 * keyword → the values that make it mean something, and what those are.
 * Anything else either makes validate's walk throw (`required: 5`) or switches
 * the keyword OFF without a word (`type: []`, `multipleOf: 0`, a NaN bound),
 * and a gate must not advertise a keyword that refuses nothing.
 * (exported for drift tests)
 */
// counted: findUnenforced charges for the lists these read
export const KEYWORD_SHAPES: [string, (v: any) => boolean, string][] = [
  [
    'type',
    (v) =>
      (typeof v === 'string' && v !== '') ||
      (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string')),
    'a non-empty string or a non-empty array of strings; an empty one lets things in',
  ],
  ['anyOf', Array.isArray, 'an array'],
  ['oneOf', Array.isArray, 'an array'],
  [
    'required',
    (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
    'an array of strings',
  ],
  ['enum', Array.isArray, 'an array'],
  [
    'properties',
    (v) => v !== null && typeof v === 'object' && !Array.isArray(v),
    'an object',
  ],
  ['items', (v) => v !== null && typeof v === 'object', 'a schema or array'],
  [
    'additionalProperties',
    (v) => typeof v === 'boolean' || (v !== null && typeof v === 'object'),
    'a boolean or schema',
  ],
  ['pattern', (v) => typeof v === 'string', 'a string'],
  ['format', (v) => typeof v === 'string', 'a string'],
  [
    '$predicate',
    (v) => typeof v === 'string' && v.trim() !== '',
    'a non-empty string; an empty one is never run',
  ],
  // the walk forgives a remainder within 1e-10 of a multiple, so a step of
  // 2e-10 or less forgives every remainder
  [
    'multipleOf',
    (v) => typeof v === 'number' && Number.isFinite(v) && v > 2e-10,
    'a finite number above 2e-10; anything else refuses nothing',
  ],
  ...(
    [
      'minimum',
      'maximum',
      'exclusiveMinimum',
      'exclusiveMaximum',
      'minLength',
      'maxLength',
      'minItems',
      'maxItems',
      'minProperties',
      'maxProperties',
    ] as const
  ).map(
    (key): [string, (v: any) => boolean, string] => [
      key,
      Number.isFinite,
      'a finite number',
    ]
  ),
]

/** constraint keyword → the type(s) it applies to; anywhere else it is dead (exported for drift tests) */
export const CONSTRAINT_DOMAINS: [string, string[]][] = [
  ['minLength', ['string']],
  ['maxLength', ['string']],
  ['pattern', ['string']],
  ['format', ['string']],
  ['minimum', ['number', 'integer']],
  ['maximum', ['number', 'integer']],
  ['exclusiveMinimum', ['number', 'integer']],
  ['exclusiveMaximum', ['number', 'integer']],
  ['multipleOf', ['number', 'integer']],
  ['items', ['array']],
  ['minItems', ['array']],
  ['maxItems', ['array']],
  ['properties', ['object']],
  ['required', ['object']],
  ['additionalProperties', ['object']],
  ['minProperties', ['object']],
  ['maxProperties', ['object']],
]

/** constraint keywords that silently stop applying when `type` is absent (null/mismatched primitives bypass them) */
const TYPE_DEPENDENT_KEYWORDS = [
  ...CONSTRAINT_DOMAINS.map(([key]) => key),
  '$predicate',
]

/**
 * Does a node let `null` in, and does the schema say so? Only `type`, `const`,
 * `enum` and the unions decide about null; every other keyword skips it.
 */
type NullWay = 'no' | 'named' | 'unnamed'
const nullWay = (s: any, known: Map<any, NullWay>): NullWay => {
  if (s === false) return 'no'
  if (s === null || typeof s !== 'object') return 'unnamed' // true, or not a schema (reported by itself)
  // once per node: every node above it that has a $predicate asks again
  const before = known.get(s)
  if (before) return before
  known.set(s, 'no') // for one that holds itself, which is reported
  const ways: NullWay[] = []
  if (Array.isArray(s.type)) ways.push(listed(s.type, 'null') ? 'named' : 'no')
  // validate takes a type of '' for no type. Marked, 'null' means undefined.
  else if (s.type) ways.push(s.type === 'null' && !s['x-tjs-undefined'] ? 'named' : 'no')
  if (s.const !== undefined) ways.push(s.const === null ? 'named' : 'no')
  if (Array.isArray(s.enum)) ways.push(listed(s.enum, null) ? 'named' : 'no')
  // free: two of them
  for (const union of [s.anyOf, s.oneOf]) {
    if (!Array.isArray(union)) continue
    work(union.length)
    let fits = 0
    let named = false
    // counted: line above the last two
    for (const branch of union) {
      const way = nullWay(branch, known)
      if (way !== 'no') fits++
      if (way === 'named') named = true
    }
    // null fits two branches of a oneOf: refused
    if (fits === 0 || (union === s.oneOf && fits > 1)) ways.push('no')
    else ways.push(named ? 'named' : 'unnamed')
  }
  const way = ways.includes('no') ? 'no' : ways.includes('named') ? 'named' : 'unnamed' // free: five at most
  known.set(s, way)
  return way
}

/**
 * Paths of anything in a schema tree a gate could advertise but validate would
 * not enforce. The schema may be a stranger's, so this has a budget too, which
 * grows with the schema. A node used in several places is walked again only if
 * it has something to report.
 */
const unenforced = (schema: any): string[] => {
  const found: string[] = []
  const outer = open(schema, undefined)
  try {
    findUnenforced(schema, 'root', found, { done: new Map(), nulls: new Map() })
  } catch (e) {
    // nested past the stack, or a getter that throws
    found.push(`root (${e === OUT ? `checking the schema ${RAN_OUT}` : `internal validation error: ${thrownReason(e)}`})`)
  } finally {
    close(outer)
  }
  return found
}
interface Walked {
  /** meeting a node while it is still being walked means it holds itself */
  done: Map<any, 'walking' | 'clean' | 'reported'>
  nulls: Map<any, NullWay>
}
const findUnenforced = (s: any, at: string, found: string[], walked: Walked): void => {
  // boolean schemas are fully enforced (true accepts all, false refuses all)
  if (s === true || s === false) return
  const report = (what: string) => {
    work(4 * at.length) // callers join them into one message, and a path can be long
    found.push(at + what)
  }
  if (s == null || typeof s !== 'object' || Array.isArray(s)) return report(' (not a schema)')
  const done = walked.done.get(s)
  if (done === 'walking') return report(' (holds itself, so it is not JSON)')
  if (done === 'clean') return
  walked.done.set(s, 'walking')
  const before = found.length
  const keys = keysOf(s)
  // counted: line above
  for (const key of keys) {
    if (
      !ENFORCED_KEYWORDS.has(key) &&
      !ANNOTATION_KEYWORDS.has(key) &&
      !key.startsWith('x-')
    ) {
      report(`.${key}`)
    }
  }
  // validate reads a keyword that is present but undefined as absent
  // counted: as the last loop
  for (const key of keys) {
    if (s[key] === undefined && ENFORCED_KEYWORDS.has(key)) {
      report(`.${key} (is undefined, so it enforces nothing)`)
    }
  }
  // each of these is read a few times below, `type` up to 17 times
  // free: three of them
  for (const list of [s.type, s.required, s.enum]) if (Array.isArray(list)) work(list.length)
  // counted: line above. About 20 of them
  for (const [key, wellFormed, expected] of KEYWORD_SHAPES) {
    if (s[key] !== undefined && !wellFormed(s[key])) {
      report(`.${key} (must be ${expected})`)
    }
  }
  // typeless constraints: per JSON Schema, applicators/constraints only apply
  // when the value matches their type — so null/undefined and mismatched
  // primitives BYPASS them entirely. A gate node must pin the type (or be
  // const/enum/anyOf/oneOf, which constrain before the null early-out).
  if (
    s.type === undefined &&
    s.const === undefined &&
    s.enum === undefined &&
    s.anyOf === undefined &&
    s.oneOf === undefined
  ) {
    const dark = TYPE_DEPENDENT_KEYWORDS.filter((key) => s[key] !== undefined) // free: 18 of them
    if (dark.length > 0) {
      report(
        ` (constraints without a type — null/undefined and mismatched ` +
          `primitives bypass ${dark.join('/')}; add an explicit type)` // free: 18 at most
      )
    }
  } else if (s.$predicate !== undefined && nullWay(s, walked.nulls) === 'unnamed') {
    // the evaluator is never asked about null, so whoever sends null skips it
    report(
      `.$predicate (null gets in without being asked, though the schema ` +
        `never says null is allowed; add an explicit type, or name null)`
    )
  }
  // cross-type dead constraints: minLength on a number, minimum on a string…
  // advertised in describe() but validate never consults them
  const types: any[] = Array.isArray(s.type) ? s.type : [s.type]
  // counted: with the shapes
  if (types.every((ty) => typeof ty === 'string')) {
    const named = JSON.stringify(types.length > 9 ? [...types.slice(0, 9), '…'] : s.type) // free: nine names
    // free: 17 of them
    for (const [key, domain] of CONSTRAINT_DOMAINS) {
      // counted: with the shapes
      if (s[key] !== undefined && !types.some((entry) => domain.includes(entry))) {
        report(`.${key} (never applies to type ${named})`)
      }
    }
  }
  // value-level holes in otherwise-enforced keywords:
  // format is an annotation for values outside ENFORCED_FORMATS
  if (typeof s.format === 'string' && !ENFORCED_FORMATS.has(s.format)) {
    report(`.format:'${s.format}'`)
  }
  // an invalid pattern regex cannot enforce anything (validate fails closed
  // on it, which would refuse every string — surface it at construction)
  if (typeof s.pattern === 'string' && matches(s.pattern, s.format === 'emoji', '') === null) {
    report('.pattern (invalid regex)')
  }
  // tuple-form items: validate walks only the declared positions, so extra
  // trailing items pass unless maxItems caps the tuple exactly
  if (Array.isArray(s.items) && s.maxItems !== s.items.length) {
    report(`.items (tuple without maxItems: ${s.items.length})`)
  }
  // const/enum compare with ===/includes — non-primitive members can never
  // match, so the gate would refuse everything
  if (isNonPrimitive(s.const)) {
    report(`.const (non-primitive; === comparison never matches)`)
  }
  // counted: with the shapes
  if (Array.isArray(s.enum) && s.enum.some(isNonPrimitive)) {
    report(`.enum (non-primitive member never matches)`)
  }
  // multi-type arrays (`['string','number']`) are enforced with union
  // semantics since 1.6.0 — a value matching any listed type passes — so
  // they no longer fail open and are legal in a gate schema.
  // counted: enforcedSubschemas
  for (const [segment, kid] of enforcedSubschemas(s)) findUnenforced(kid, `${at}.${segment}`, found, walked)
  walked.done.set(s, found.length === before ? 'clean' : 'reported')
}

/**
 * List the schema-tree locations where the schema uses something `validate`
 * does **not** enforce — a keyword outside `ENFORCED_KEYWORDS` (`allOf`, `not`,
 * `$ref`, `if`/`then`, `patternProperties`, …), a `format` outside
 * `ENFORCED_FORMATS`, an invalid `pattern`, a non-primitive `const`/`enum`, a
 * constraint without a `type`, and so on — each as a `root.path.keyword` string. Empty
 * means the schema is fully within the enforced subset. A schema that takes too
 * long to check says so in the list, so it is never empty for one.
 *
 * This is the honest counterpart to `validate` returning a boolean: `validate`
 * silently ignores what it can't check, so a consumer (a schema-driven form, a
 * VM metering cost) uses this to WARN — "this schema uses `allOf`, which is not
 * validated" — instead of implying a check that didn't happen. It never throws
 * (unlike `agentContract`, which refuses such schemas); it just reports. Same
 * walker the gate uses, so the two never drift.
 */
export function unenforcedKeywords(schema: SchemaLike): string[] {
  const s = toPlain(schema)
  if (s === true || s === false) return []
  return unenforced(s)
}

/** `true`, or why not. The seams are `true | Error`, so an internal throw (a
 * malformed schema, a throwing evaluator) fails CLOSED as a reason. */
const judge = (value: unknown, schema: JSONSchema | boolean, strict: boolean, budget?: Budget): true | string => {
  const reasons: string[] = []
  try {
    return (
      validateResolved(value, schema, {
        strict,
        budget,
        onError: (errAt, msg) => void reasons.push(`${errAt}: ${msg}`),
      }) || reasons.join('; ') // free: validate says one thing, then stops
    )
  } catch (e) {
    return `internal validation error: ${thrownReason(e)}`
  }
}

/**
 * The twin of {@link agentContract} for a per-value plug such as tosijs's
 * `setContractValidator(contractValidator)`: judge ONE value against one
 * schema and answer `true`, or an `Error` whose message is the reason.
 *
 * `validate` is the wrong function to hand such a plug: it answers a bare
 * boolean, and ignores keywords it does not enforce. This never throws, always
 * checks every item, within `validate`'s built-in work budget, and refuses what
 * `agentContract` refuses. There is no construction step here, so a schema with
 * anything in {@link unenforcedKeywords} gets an `Error` for EVERY value, and
 * so does one carrying `$predicate` while no evaluator is registered.
 *
 * It walks the schema on each call to find those. For a fixed schema judged at
 * a high rate, `agentContract` does that once, at construction.
 */
export const contractValidator = (value: unknown, schema: SchemaLike): true | Error => {
  try {
    const plain = toPlain(schema)
    const dead = unenforced(plain)
    if (dead.length > 0) {
      return new Error(`schema uses keyword(s) validate does not enforce — ${dead.join(', ')}`) // counted: `report`
    }
    if (hasPredicate(plain) && getPredicateEvaluator() == null) {
      return new Error('schema carries a $predicate but no evaluator is registered')
    }
    const verdict = judge(value, plain, true)
    return verdict === true ? true : new Error(verdict)
  } catch (e) {
    // a schema the walks themselves can't survive (cyclic, a throwing getter)
    return new Error(`internal validation error: ${thrownReason(e)}`)
  }
}

/**
 * Build an {@link AgentContract} over a map of root path → schema (builders
 * or plain JSON Schema). Judges every proposal against the whole-root schema,
 * so `required` on siblings, cross-field constraints, and root-level
 * `$predicate`s all see deep edits; ignores writes outside contracted roots.
 *
 * Fail-closed by construction:
 * - schemas are deep-copied in (and out via `describe()`), so no caller-side
 *   mutation can rewrite the gate after the fact;
 * - schemas using keywords `validate` does not enforce (`allOf`, `not`,
 *   `$ref`, `if`/`then`, `patternProperties`, …), formats outside
 *   `ENFORCED_FORMATS`, or uncapped tuple `items` are refused with an Error
 *   at construction rather than silently un-enforced; nested contracted
 *   roots are refused too (which root judges a deep write would be ambiguous);
 * - every write that touches a contracted root — at it, under it, or ABOVE
 *   it (an ancestor write replaces the contracted subtree) — must carry a
 *   proposal for that exact root; anything else is a protocol breach. An
 *   ancestor write spanning several contracted roots is refused outright: one
 *   proposal cannot cover them, so the surface must decompose the write;
 * - a contracted schema carrying `$predicate` refuses writes while no
 *   evaluator is registered — skipping the predicate would fail open.
 *
 * Validation is strict by default — a gate that stochastically samples isn't
 * a gate. Pass `{ strict: false }` to accept sampled validation on huge roots.
 *
 * Each check has a work budget, `validate`'s own unless you set one, and a write
 * that runs out of it is refused. See {@link Budget}.
 */
export const agentContract = (
  schemas: Record<string, SchemaLike>,
  options?: { strict?: boolean; unknownPath?: 'allow' | 'refuse'; budget?: Budget }
): AgentContract => {
  // Same guard as `unknownPath` below: a non-boolean is a mistake in
  // configuration, and a gate should say so when it is built. Since 1.16.0
  // only `false` samples, so `0` or `''` would check in full, but
  // `{ strict: process.env.STRICT_GATE }` holding the string 'false' would
  // then do the opposite of what it says.
  const rawStrict = options?.strict
  if (rawStrict !== undefined && typeof rawStrict !== 'boolean') {
    throw new Error(
      `agentContract: strict must be a boolean, got ${JSON.stringify(rawStrict)} — ` +
        `only the literal false samples, so anything else is a mistake in configuration`
    )
  }
  const strict = rawStrict ?? true
  // and for the same reason: `budget: '1e6'` would refuse every write
  const budget = options?.budget
  if (budget !== undefined && !(typeof budget === 'number' && budget > 0)) {
    throw new Error(`agentContract: budget must be a number of steps above 0, got ${String(budget)}`)
  }
  // 'allow' (default, unchanged) — a write touching no contracted root passes,
  // which is right for a surface that deliberately contracts a subset.
  // 'refuse' — such a write is a breach. Opt-in because it is only correct when
  // the gate is meant to cover the WHOLE surface; defaulting to it would break
  // every existing partial-contract consumer. See #10: `check()` returning bare
  // `true` for both "valid" and "uncontracted" makes the natural
  // `if (verdict !== true) refuse()` silently unvalidated over every
  // uncontracted root, so the fail-closed posture has to be expressible.
  // Validated at construction, loudly: this is the one option whose entire
  // purpose is a fail-CLOSED posture, so a typo ('Refuse', or a value arriving
  // from config/over the wire) silently degrading to fail-open would be the
  // exact hole it exists to close. The same module already throws on a schema
  // keyword typo (`minumum`) for this reason — an option typo deserves no less.
  //
  // Check the RAW option before defaulting: `?? 'allow'` collapses `null` into
  // the permissive value, so a parsed-JSON `{"unknownPath": null}` — precisely
  // the config/over-the-wire case this guard names — would sail through while
  // 'Refuse' threw. Only an explicitly absent option may default.
  const rawUnknownPath = options?.unknownPath
  if (
    rawUnknownPath !== undefined &&
    rawUnknownPath !== 'allow' &&
    rawUnknownPath !== 'refuse'
  ) {
    throw new Error(
      `agentContract: unknownPath must be 'allow' or 'refuse', got ` +
        `${JSON.stringify(options?.unknownPath)} — an unrecognized value would ` +
        `fall back to 'allow' and fail open, which is what this option exists to prevent`
    )
  }
  const unknownPath: 'allow' | 'refuse' = rawUnknownPath ?? 'allow'
  // null-prototype maps: a root literally named '__proto__' must land as an
  // own key, not silently become a prototype assignment (dropping the root
  // from the gate entirely)
  const plain: Record<string, JSONSchema | boolean> = Object.create(null)
  const predicated: Record<string, boolean> = Object.create(null)
  for (const [root, schema] of Object.entries(schemas)) {
    const copy = structuredClone(toPlain(schema))
    const dead = unenforced(copy)
    if (dead.length > 0) {
      throw new Error(
        `agentContract('${root}'): schema uses keyword(s) validate does not enforce — ` +
          `${dead.join(', ')} — a gate must not fail open. Remove them, or express ` +
          `the constraint via $predicate.`
      )
    }
    plain[root] = copy
    predicated[root] = hasPredicate(copy)
  }
  const roots = Object.keys(plain)
  const rootSegments: Record<string, string[]> = Object.create(null)
  for (const root of roots) {
    const segs = root.split('.')
    if (!segs.every((seg) => ROOT_SEGMENT.test(seg))) {
      throw new Error(
        `agentContract: root '${root}' is not a dotted name (each segment ` +
          `${ROOT_SEGMENT}, ASCII, not NaN)` +
          (/\[|(^|\.)\d+($|\.)/.test(root)
            ? `. An element-scoped root is refused: which element it names is ` +
              `known only at runtime, from the data, so contract the containing array instead`
            : '')
      )
    }
    rootSegments[root] = segs
  }
  for (const a of roots) {
    for (const b of roots) {
      const inner = rootSegments[a]!
      const outer = rootSegments[b]!
      if (a !== b && outer.length < inner.length && outer.every((seg, i) => seg === inner[i])) {
        throw new Error(
          `agentContract: root '${a}' is nested under root '${b}' — which ` +
            `root judges a deep write would be ambiguous; contract the outer root only`
        )
      }
    }
  }
  // A write touches a root when one segment list is a prefix of the other:
  // at or under it (the path is longer) or above it (an ancestor write
  // replaces the contracted subtree). A selector matches any segment — it
  // could resolve to that key at runtime — so a write the gate cannot place
  // counts as touching every root it might reach.
  const touched = (path: Segment[]): string[] =>
    roots.filter((root) => {
      const segs = rootSegments[root]!
      const n = Math.min(segs.length, path.length)
      for (let i = 0; i < n; i++) if (path[i] !== ANY && path[i] !== segs[i]) return false
      return true
    })
  /** every contracted root this write would touch (at, under, or above) */
  const affectedRoots = (path: string): string[] => {
    // A non-string or malformed path THROWS here rather than answering `[]`.
    // The never-throw contract belongs to check() (which guards before ever
    // calling this), not to a query helper — and `[]` would be actively
    // dangerous, because the documented posture is
    // `if (affectedRoots(path).length === 0) { …ungated… }`: a path the gate
    // cannot place would read as "touches nothing" and be waved through.
    if (typeof path !== 'string') {
      throw new TypeError(
        `affectedRoots(path): path must be a string, got ${
          path === null ? 'null' : typeof path
        } — cannot locate a write that has no path`
      )
    }
    const segs = parsePath(path)
    if (typeof segs === 'string') {
      throw new SyntaxError(`affectedRoots(path): ${segs} — cannot locate the write`)
    }
    return touched(segs)
  }
  return {
    affectedRoots,
    check(path, _value, proposal) {
      // check()'s contract is `true | Error` and it never throws (documented
      // since 1.5.0) — a non-string path must therefore come back as a refusal,
      // not a raw TypeError from the matcher. Fails CLOSED: an unjudgeable
      // path is a breach regardless of `unknownPath`.
      if (typeof path !== 'string') {
        return new Error(
          `contract breach — path must be a string, got ${
            path === null ? 'null' : typeof path
          }; the gate cannot judge a write it cannot locate`
        )
      }
      const at = path || "''"
      const segs = parsePath(path)
      if (typeof segs === 'string') {
        // fails CLOSED regardless of `unknownPath`: a path the gate cannot
        // parse is a path it cannot place, and "touches no root" was the
        // fail-open in every round of 1.10.0's reverted matcher
        return new Error(`contract breach at ${at} — ${segs}; the gate cannot place this write`)
      }
      const affected = touched(segs)
      if (affected.length === 0) {
        // touches no contracted root — allowed by default, a breach under
        // { unknownPath: 'refuse' }
        if (unknownPath === 'refuse') {
          return new Error(
            `contract breach at ${at} — path touches no contracted root and ` +
              `the gate is { unknownPath: 'refuse' }; contract this root or ` +
              `route the write around the gate deliberately`
          )
        }
        return true
      }
      if (proposal == null) {
        return new Error(
          `contract breach at ${at} — write affecting contracted root ` +
            `'${affected[0]}' arrived without a proposal`
        )
      }
      // the ONE proposal must cover every affected root — a typo'd or
      // adversarial proposal.root, or an ancestor write spanning several
      // contracted roots, must not disarm the gate
      const uncovered = affected.filter((root) => root !== proposal.root)
      if (uncovered.length > 0) {
        return new Error(
          `contract breach at ${at} — proposal root '${proposal.root}' ` +
            `does not cover contracted root(s) ` +
            uncovered.map((root) => `'${root}'`).join(', ') +
            (affected.length > 1
              ? '; decompose the write below the shared ancestor'
              : '')
        )
      }
      const schema = plain[proposal.root]!
      if (predicated[proposal.root] && getPredicateEvaluator() == null) {
        return new Error(
          `contract breach at ${at} — contracted root '${proposal.root}' carries ` +
            `a $predicate but no evaluator is registered; the gate would fail open`
        )
      }
      const verdict = judge(proposal.proposed, schema, strict, budget)
      return verdict === true
        ? true
        : new Error(`contract violation at ${at} — ${verdict}`)
    },
    describe: () => {
      // per-root clone into a fresh plain object; a '__proto__' root must
      // survive as an own key of the output too
      const out: Record<string, JSONSchema | boolean> = {}
      for (const root of roots) {
        Object.defineProperty(out, root, {
          value: structuredClone(plain[root]),
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
      return out
    },
  }
}

export interface ExampleFinding {
  /** where in the schema tree, e.g. `root` or `root.properties.qty` */
  schemaPath: string
  kind: 'example' | 'counterexample'
  /** index within the node's `examples` / `$counterexamples` array */
  index: number
  /**
   * `rejected` — an example its own schema refuses (a lying spec);
   * `accepted` — a counterexample the gate lets through;
   * `unverifiable` — the computational half went unchecked: the entry passes
   * structurally but a `$predicate` applies and no evaluator is registered, or
   * the evaluator did not judge the value, or the check ran out of its work
   * budget (`reasons` says why)
   */
  problem: 'rejected' | 'accepted' | 'unverifiable'
  reasons?: string[]
}

/**
 * Child schema nodes the EXAMPLES LINT visits: everything validate recurses
 * into, plus places examples can live that validate never executes
 * (`prefixItems`, `allOf`, `not`, `$defs`). A node in one of those is still
 * linted against itself, because its examples are claims about it.
 */
const subschemas = (s: any): [string, any][] => {
  if (s == null || typeof s !== 'object') return []
  const kids = enforcedSubschemas(s)
  if (Array.isArray(s.prefixItems)) {
    s.prefixItems.forEach((item: any, i: number) => kids.push([`prefixItems.${i}`, item]))
  }
  if (Array.isArray(s.allOf)) s.allOf.forEach((sub: any, i: number) => kids.push([`allOf.${i}`, sub]))
  if (s.not !== undefined) kids.push(['not', s.not])
  if (s.$defs && typeof s.$defs === 'object') {
    for (const k of Object.keys(s.$defs)) kids.push([`$defs.${k}`, s.$defs[k]])
  }
  return kids
}

/**
 * Can validating against `s` RUN a `$predicate`? Only along the subtrees
 * validate executes. A predicate in `not`, `allOf` or `$defs` never runs (they
 * are unenforced), so it cannot make a verdict "unverifiable". Walking the
 * lint tree here reported unverifiable for counterexamples that are accepted
 * whatever any evaluator says.
 */
// free: each node once, and the gates have walked it before, on a budget
const hasPredicate = (s: any, seen = new Set<any>()): boolean => {
  if (s == null || typeof s !== 'object' || seen.has(s)) return false
  seen.add(s)
  // free: as above
  return typeof s.$predicate === 'string' || enforcedSubschemas(s).some(([, kid]) => hasPredicate(kid, seen))
}

/**
 * Lint a schema's own example data, recursively: every `examples` entry must
 * be accepted by the node that carries it, every `$counterexamples` entry
 * must be refused. Returns findings (empty = the spec doesn't lie); their
 * ORDER is not part of the contract (key on `schemaPath` + `index`). Runs
 * strict — an example a full scan would refuse is a lie even if sampling
 * might miss it.
 */
export function checkExamples(schemaOrBuilder: SchemaLike): ExampleFinding[] {
  const findings: ExampleFinding[] = []
  const visit = (s: any, at: string) => {
    if (s == null || typeof s !== 'object') return
    // once per node, not per passing (counter)example
    let predicateMemo: boolean | undefined
    const nodeHasPredicate = () => (predicateMemo ??= hasPredicate(s))
    if (Array.isArray(s.examples)) {
      s.examples.forEach((example: unknown, index: number) => {
        const reasons: string[] = []
        const scope: PredicateScope = {}
        let ok: boolean
        try {
          ok = validateResolved(
            example,
            s,
            {
              strict: true,
              onError: (p, m) => void reasons.push(`${p}: ${m}`),
            },
            scope
          )
        } catch (e) {
          ok = false
          reasons.push(`internal validation error: ${thrownReason(e)}`)
        }
        if (!ok) {
          findings.push({
            schemaPath: at,
            kind: 'example',
            index,
            problem: scope.refused === undefined ? 'rejected' : 'unverifiable',
            reasons,
          })
        } else if (getPredicateEvaluator() == null && nodeHasPredicate()) {
          // structurally fine, but the predicate half went unchecked — the
          // example is not yet PROVEN accepted
          findings.push({
            schemaPath: at,
            kind: 'example',
            index,
            problem: 'unverifiable',
          })
        }
      })
    }
    if (Array.isArray(s.$counterexamples)) {
      s.$counterexamples.forEach((counter: unknown, index: number) => {
        const reasons: string[] = []
        const scope: PredicateScope = {}
        let passes: boolean
        try {
          passes = validateResolved(
            counter,
            s,
            {
              strict: true,
              onError: (p, m) => void reasons.push(`${p}: ${m}`),
            },
            scope
          )
        } catch {
          passes = false // a throw is a refusal — the counterexample held
        }
        if (scope.refused !== undefined) {
          // refused because nothing judged it, which proves nothing about the gate
          findings.push({
            schemaPath: at,
            kind: 'counterexample',
            index,
            problem: 'unverifiable',
            reasons,
          })
        } else if (passes) {
          const unverifiable =
            getPredicateEvaluator() == null && nodeHasPredicate()
          findings.push({
            schemaPath: at,
            kind: 'counterexample',
            index,
            problem: unverifiable ? 'unverifiable' : 'accepted',
          })
        }
      })
    }
    for (const [segment, kid] of subschemas(s)) {
      visit(kid, `${at}.${segment}`)
    }
  }
  visit(toPlain(schemaOrBuilder), 'root')
  return findings
}
