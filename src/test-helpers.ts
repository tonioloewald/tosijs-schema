// Shared test fixtures. Not shipped (not re-exported from index.ts) and kept
// out of the coverage table by bunfig.toml.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PredicateEvaluator } from './schema'

/** a real Node, for what Bun can't show; `undefined` where there is none */
export const node = globalThis.Bun?.which('node') ?? undefined
/** run a script on Node, given the library's path and this file's; what it printed */
export const onNode = async (script: string, input = ''): Promise<any> => {
  const dir = mkdtempSync(join(tmpdir(), 'tosijs-schema-node-'))
  try {
    for (const [from, to] of [['../index.ts', 'index.mjs'], ['test-helpers.ts', 'helpers.mjs']] as const) {
      const built = await Bun.build({ entrypoints: [join(import.meta.dir, from)], outdir: dir, target: 'node', format: 'esm', naming: to })
      if (!built.success) throw new Error(`${from}: ${built.logs.join()}`)
    }
    const ran = Bun.spawnSync([node!, '-e', script, join(dir, 'index.mjs'), join(dir, 'helpers.mjs')], { stdin: Buffer.from(input) })
    if (ran.stderr.length) throw new Error(ran.stderr.toString())
    return JSON.parse(ran.stdout.toString())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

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


const times = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i))
const dict = (n: number, key: (i: number) => any, value: (i: number) => any) =>
  Object.fromEntries(times(n, (i) => [key(i), value(i)]))
/** claims a length of 4 billion, holds `first` */
const claims = (first: any) => Object.assign(new Array(4_294_967_295), { 0: first })
/** an equal string that isn't the same one, so that comparing them reads both */
const again = (text: string): string => JSON.parse(JSON.stringify(text))
const each = (items: any) => ({ type: 'array', items })
/** a schema that fails is tried for every item, since the next one passes */
const tried = (schema: any) => each({ anyOf: [schema, {}] })

/**
 * Data and schemas meant to take much longer than they look. None may take long,
 * on Bun or on Node: budget.test.ts and node-keys.test.ts put each through
 * `validate` and `filter`. Most of them once did take seconds (1.17.0's review).
 * Each is made when it is asked for: some take tens of MB.
 */
export const hostile: Record<string, () => [data: any, schema: any]> = {
  // a schema can come from a stranger too, and by structured clone
  'anyOf that claims 4 billion': () => [1, { anyOf: claims({ type: 'string' }) }],
  'oneOf that claims 4 billion': () => [1, { oneOf: claims({ type: 'string' }) }],
  'anyOf that claims 4 billion, refused by what is beside it': () => [{ a: 1 }, { const: 1, anyOf: claims({ type: 'string' }) }],
  'oneOf that claims 4 billion, refused by what is beside it': () => [{ a: 1 }, { const: 1, oneOf: claims({ type: 'string' }) }],
  'enum that claims 4 billion': () => [1, { enum: claims(1) }],
  'type that claims 4 billion': () => [1, { type: claims('string') }],
  'type that claims 4 billion, for null': () => [null, { type: claims('string') }],
  'required that claims 4 billion': () => [{ a: 1 }, { type: 'object', required: claims('a') }],
  'items that claim 4 billion': () => [[1], { type: 'array', items: claims({}) }],
  '1 million branches': () => [times(100, () => 1), each({ anyOf: times(1_000_000, () => ({ type: 'string' })) })],
  '1 million properties': () => [times(100, () => ({})), each({ type: 'object', properties: dict(1_000_000, (i) => 'p' + i, () => ({})) })],
  '1 million required': () => [times(100, () => ({ a: 1 })), each({ type: 'object', required: times(1_000_000, () => 'a') })],
  'an enum of 1 million': () => [times(1000, () => 'x'), each({ enum: times(1_000_000, (i) => i) })],
  '1 million types': () => [times(1000, () => 'x'), each({ type: times(1_000_000, () => 'number') })],
  '100,000 types, for nulls': () => [times(200_000, () => null), each({ type: [...times(100_000, () => 'number'), 'null'] })],
  '100,000 types, tried and refused': () => [times(5000, () => 'x'), tried({ type: times(100_000, () => 'number') })],
  '20,000 properties, the first one wrong': () => [times(5000, () => ({ p0: 'x' })), tried({ type: 'object', properties: dict(20_000, (i) => 'p' + i, () => ({ type: 'number' })) })],
  'type names of 1 MB': () => [times(5000, () => 1), tried({ type: ['x'.repeat(1_000_000), 'y'.repeat(1_000_000)] })],
  'a const of 1 MB': () => { const text = 'x'.repeat(1_000_000); return [times(20_000, () => text), each({ const: again(text) })] },
  'an enum of 1 MB strings': () => {
    const text = 'x'.repeat(1_000_000)
    return [times(5000, () => text), each({ enum: [...times(5, (i) => again(text.slice(1) + i)), again(text)] })]
  },
  'required as a Set': () => [times(1000, () => ({ a: 1 })), tried({ type: 'object', required: new Set(times(100_000, (i) => 'a' + i)) })],
  'a tuple of 100,000': () => { const row = times(100_000, () => 1); return [times(1000, () => row), each({ type: 'array', items: times(100_000, () => ({})) })] },
  // regular expressions and formats
  'a pattern of 100 KB': () => [times(100_000, () => 'a'), each({ type: 'string', pattern: 'a|' + 'b'.repeat(100_000) })],
  'a pattern that is not one': () => [times(100_000, () => 'a'), tried({ type: 'string', pattern: '(' })],
  '10,000 patterns that are not': () => [times(100, () => 'a'), each({ anyOf: [...times(10_000, (i) => ({ type: 'string', pattern: '(' + i })), {}] })],
  '10,000 patterns': () => [times(100, () => 'a'), each({ anyOf: [...times(10_000, (i) => ({ type: 'string', pattern: 'b' + i })), {}] })],
  // Node only finds out when it runs
  'a pattern too large for the engine': () => [times(20_000, () => 'a'), tried({ type: 'string', pattern: '(?=' + 'a'.repeat(2_000_000) + ')' })],
  // and this one after 180 ms, unless the budget stops it first
  'a pattern of Unicode properties, too large for the engine': () => [times(100, () => 'a'), each({ anyOf: [{ type: 'string', format: 'emoji', pattern: '\\p{L}'.repeat(12_000) }, {}] })],
  '40 patterns of Unicode properties': () => [['a'], each({ anyOf: [...times(40, (i) => ({ type: 'string', format: 'emoji', pattern: '\\p{L}'.repeat(1000) + i })), {}] })],
  'URLs that are not': () => [times(100_000, () => 'nope'), tried({ type: 'string', format: 'uri' })],
  'emoji that are not': () => [times(100_000, () => 'nope'), tried({ type: 'string', format: 'emoji' })],
  'a host of combining marks': () => ['http://a' + '\u0315\u0300'.repeat(250_000) + '/', { type: 'string', format: 'uri' }],
  'a host of Chinese': () => ['http://' + times(250_000, (i) => String.fromCharCode(0x4e00 + ((i * 7919) % 20_000))).join('') + '/', { type: 'string', format: 'uri' }],
  'a file host of combining marks': () => ['file://' + '\u0315\u0300'.repeat(250_000) + '@x/', { type: 'string', format: 'uri' }],
  // things that count as lists
  'a String object of 5 MB': () => { const text = Object('x'.repeat(5_000_000)); return [times(10, () => text), each({ type: 'object', additionalProperties: {} })] },
  'typed arrays in a oneOf': () => { const bytes = new Uint8Array(5_000_000); return [{ a: bytes, b: bytes, junk: 1 }, { type: 'object', oneOf: [{ properties: { a: {} }, additionalProperties: false }, { properties: { a: {}, b: {} }, additionalProperties: false }] }] },
  // number keys chosen to share a hash, which Node lists and copies slowly
  '40 objects with chosen keys': () => { const one = JSON.stringify(dict(4000, ((keys) => (i) => keys[i])(clashing(4000)), () => 1)); return [times(40, () => JSON.parse(one)), each({ type: 'object', additionalProperties: {} })] },
  '40 lists with chosen indexes': () => { const keys = clashing(4000); return [times(40, () => { const list: any[] = []; for (const k of keys) list[k] = 1; return list }), each(each({}))] },
  'a schema with chosen names, copied for each row': () => [times(200, () => ({ a: 1 })), each({ properties: dict(4000, ((keys) => (i) => keys[i])(clashing(4000)), () => ({})), anyOf: [{ properties: { a: {} } }] })],
  'a schema with chosen keywords, copied for each row': () => [times(200, () => ({ a: 1 })), each({ ...dict(4000, ((keys) => (i) => keys[i])(clashing(4000)), () => 1), anyOf: [{ properties: { a: {} } }] })],
}


/**
 * Asks the same questions again after the process has been busy, and after calls
 * that ran out of stack, and says which answers changed. None may: what a call
 * answers depends on what it was given. repeatable.test.ts runs it here and on Node.
 * `compileDeep` also compiles patterns with the stack nearly full. Not on Node:
 * it ends the process there ("RegExpCompiler Allocation failed"), for anyone.
 */
export const changedAnswers = (m: any, compileDeep: boolean): string[] => {
  // parsed, as data off the wire is: engines store those strings differently
  const TEXTS: string[] = JSON.parse(JSON.stringify([
    'https://m\u00fcnchen.de/', 'https://espa\u00f1a.es/a?b=\u00fc', 'https://example.com/', 'https://\u4f8b\u3048.jp/', 'https://\u043f\u0440.\u0440\u0444/',
    'https://m%C3%BCnchen.de/', 'nope', 'http://', 'mailto:a@b.co', 'a@b.co', '\u00fc@b.co', 'a@b', '2026-02-28', '2026-02-30',
    '2026-02-28T10:00:00Z', '2016-12-31T23:59:60Z', '2026-02-28 10:00', '10.0.0.1', '10.0.0.256', '3fa9c1d2-0000-4000-8000-000000000000',
    '\ud83d\ude00', '\u00a9', '', 'abc',
  ]))
  const SCHEMAS = [
    ...['email', 'uri', 'date', 'date-time', 'ipv4', 'uuid', 'emoji', 'other'].map((format) => ({ type: 'string', format })),
    ...['^a', 'b$', '\\u00fc', '[\u00fc\u00f1]', '(', '\\d{2}'].map((pattern) => ({ type: 'string', pattern })),
    { type: 'string', pattern: '\\p{Extended_Pictographic}', format: 'emoji' },
    { type: 'string', oneOf: [{ pattern: '^a' }, { pattern: 'c$' }] },
  ]
  // With a set budget too, from nearly nothing to plenty: what a call can afford
  // may not depend on which patterns an earlier one compiled.
  const changed: string[] = []
  const LONG = [0, 1, 2, 3, 4].map((i) => ({ type: 'string', pattern: '^(?:' + 'x'.repeat(160) + i + '|a)' }))
  const ROW = { type: 'object', properties: Object.fromEntries(LONG.map((schema, i) => ['f' + i, schema])) }
  const MIXED = { anyOf: [{ type: 'string', format: 'emoji', pattern: '\\p{L}+1' }, { type: 'string', pattern: '\\p{L}+1' }, LONG[0], { type: 'string', pattern: '(' }, {}] }
  const row = { f0: 'a', f1: 'a', f2: 'a', f3: 'a', f4: 'a' }
  const BUDGETS = Array.from({ length: 60 }, (_, i) => 50 * (i + 1))
  const afford = () => BUDGETS.map((budget) => [m.validate(row, ROW, { budget }), m.validate(['a', 'a'], { items: MIXED }, { budget }), !(m.filter(row, ROW, { budget }) instanceof Error)])
  const cold = JSON.stringify(afford())
  const affords = (when: string) => {
    if (JSON.stringify(afford()) !== cold) changed.push(`${when}: what a budget buys`)
  }
  const ask = () => SCHEMAS.map((schema) => TEXTS.map((text) => m.validate(text, schema)))
  const first = ask()
  const compare = (when: string) =>
    ask().forEach((row, i) => row.forEach((answer, j) => {
      if (answer !== first[i]![j]) changed.push(`${when}: ${JSON.stringify(SCHEMAS[i])} ${JSON.stringify(TEXTS[j])} was ${first[i]![j]}`)
    }))
  affords('with every pattern compiled before')
  // enough other patterns to push those out
  for (let i = 0; i < 2100; i++) m.validate('a', { type: 'string', pattern: 'b' + i })
  affords('with none of them left')
  for (let i = 0; i < 400; i++) ask() // 9,600 for each format
  compare('after 9,600 calls')
  // the engines optimise a single question sooner than a mixture
  for (const [i, schema] of SCHEMAS.entries()) {
    for (const [j, text] of TEXTS.entries()) {
      if (!first[i]![j]) continue
      for (let k = 0; k < 20_000; k++) {
        if (m.validate(text, schema)) continue
        changed.push(`call ${k}: ${JSON.stringify(schema)} ${JSON.stringify(text)} was true`)
        break
      }
    }
  }
  // Ask at every depth there is, so that some calls run out of stack at each
  // step of the work. `fresh` patterns are compiled down there, the rest aren't.
  const fresh: any[] = []
  const down = (depth: number, step: number): void => {
    const schema = { type: 'string', pattern: `a|${step}|${depth}` }
    if (compileDeep) fresh.push(schema)
    try {
      if (compileDeep) m.validate('abc', schema)
      m.validate('abc', SCHEMAS[8 + (depth % 6)])
      m.filter({ a: 'abc' }, { type: 'object', properties: { a: SCHEMAS[depth % 8] } })
    } catch {}
    down(depth + 1, step)
  }
  for (let step = 0; step < 12; step++) {
    fresh.length = 0
    // a different start, so the stack ends at a different place
    const start = (more: number): void => (more ? start(more - 1) : down(0, step))
    try { start(step) } catch {}
    for (const schema of fresh.slice(-500)) {
      if (!m.validate('abc', schema)) changed.push(`after running out of stack: ${JSON.stringify(schema)}`)
    }
  }
  compare('after running out of stack')
  return changed
}
