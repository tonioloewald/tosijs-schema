// The work budget (v1.17.0, board #6055): every public call counts its work, and
// a call that runs out fails. What makes that worth having is that NOTHING loops
// without counting, so most of this file throws shapes at it and looks at the
// clock. Limits are ~10x what they take, so a slow machine passes and an
// uncounted loop doesn't.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { agentContract, checkExamples, contractValidator } from './contract'
import { M } from './monad'
import { filter, s, setPredicateEvaluator, setWarnings, validate } from './schema'
import { clashing } from './test-helpers'

const STEPS = 2_000_000
const SOON = 1000 // ms; 2 million steps take 10 to 80
const RAN_OUT = 'ran out of its work budget'

const times = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i))
const dict = (n: number, key: (i: number) => any, value: (i: number) => any) =>
  Object.fromEntries(times(n, (i) => [key(i), value(i)]))
const timed = <T>(f: () => T): [T, number] => {
  const t = performance.now()
  return [f(), performance.now() - t]
}
/** what a call answered, and why not */
const ask = (value: any, schema: any, budget?: number): [boolean, string] => {
  let why = ''
  return [validate(value, schema, { budget, onError: (at, msg) => void (why ||= `${at}: ${msg}`) }), why]
}

beforeEach(() => setWarnings(false))
afterEach(() => {
  setWarnings(true)
  setPredicateEvaluator(null)
})

describe('running out is a failure', () => {
  const LIST = { type: 'array', items: { type: 'number' } }
  const list = times(10_000, (i) => i)

  test('validate answers false and says why', () => {
    expect(ask(list, LIST, 100)).toEqual([false, `root: ${RAN_OUT}`])
    expect(ask(list, LIST, 1_000_000)).toEqual([true, ''])
    expect(ask(list, LIST)).toEqual([true, ''])
  })

  test('filter answers an Error, with or without validation', () => {
    for (const skipValidation of [false, true]) {
      let why = ''
      const got = filter(list, LIST, { budget: 100, skipValidation, onError: (at, msg) => void (why = `${at}: ${msg}`) })
      expect(got).toBeInstanceOf(Error)
      expect([got.message, why]).toEqual([`root: ${RAN_OUT}`, `root: ${RAN_OUT}`])
    }
    expect(filter(list, LIST, { budget: 1_000_000 })).toEqual(list)
  })

  test('a branch that ran out is not a branch that did not match', () => {
    // read as "no match", the open branch would accept
    expect(ask(list, { anyOf: [LIST, {}] }, 100)).toEqual([false, `root: ${RAN_OUT}`])
    expect(ask(list, { oneOf: [LIST, { type: 'string' }, {}] }, 100)).toEqual([false, `root: ${RAN_OUT}`])
    expect(filter(list, { anyOf: [LIST, {}] }, { budget: 100 }).message).toBe(`root: ${RAN_OUT}`)
    expect(filter(list, { oneOf: [LIST, {}] }, { budget: 100, skipValidation: true }).message).toBe(`root: ${RAN_OUT}`)
  })

  test('a budget that is not a number of steps is spent at once; Infinity never is', () => {
    for (const bad of [0, -1, NaN, 'lots', {}] as any[]) expect(ask(1, { type: 'number' }, bad)[0]).toBe(false)
    expect(ask(1, { type: 'number' }, null as any)[0]).toBe(true) // absent, in a parsed config
    expect(ask(list, LIST, Infinity)[0]).toBe(true)
  })

  test('each call has its own, and the one it interrupted goes on with what it had', () => {
    const inner: boolean[] = []
    const nested = { get a() { inner.push(validate(list, LIST), validate(list, LIST, { budget: 100 })); return 1 } }
    // 200 steps would not cover the inner calls
    expect(ask(nested, { type: 'object', properties: { a: { type: 'number' } } }, 200)[0]).toBe(true)
    expect([...new Set(inner)]).toEqual([true, false])
    // and an outer call that has run out is not revived by an inner one
    const rows = times(1000, () => nested)
    expect(ask(rows, { type: 'array', items: { type: 'object', properties: { a: { type: 'number' } } } }, 500)[1]).toBe(`root: ${RAN_OUT}`)
  })

  test("an error thrown by the caller's own code still gets out, and leaves nothing behind", () => {
    const boom = () => { throw new Error('mine') }
    expect(() => validate('x', { type: 'number' }, { budget: 100, onError: boom })).toThrow('mine')
    expect(() => validate(list, LIST, { budget: 100, onError: boom })).toThrow('mine')
    expect(validate(list, LIST)).toBe(true)
  })

  test("a builder's own validate takes it", () => {
    expect(s.array(s.number).validate(list, { budget: 100 })).toBe(false)
    expect(s.array(s.number).validate(list)).toBe(true)
  })
})

describe('the gates', () => {
  const LIST = { type: 'array', items: { type: 'number' } }
  const list = times(10_000, (i) => i)
  const write = (budget?: number) =>
    agentContract({ list: LIST }, { budget }).check('list', list, { root: 'list', proposed: list })

  test('agentContract takes a budget, and refuses the write that runs out', () => {
    expect((write(100) as Error).message).toContain(RAN_OUT)
    expect(write(1_000_000)).toBe(true)
    expect(write()).toBe(true)
  })

  test('agentContract refuses a budget that is a mistake when it is built', () => {
    for (const bad of [0, -1, NaN, '1000', null] as any[]) {
      expect(() => agentContract({ list: LIST }, { budget: bad })).toThrow('budget must be a number')
    }
    expect(() => agentContract({ list: LIST }, { budget: Infinity })).not.toThrow()
  })

  // each of 1,000 values fits only the last of 200,000 branches: 200 million tries
  const BRANCHES = { type: 'array', items: { anyOf: times(200_000, (i) => ({ const: i })) } }
  const worst = times(1000, () => 199_999)

  test('without one, every entry point uses the built-in one', async () => {
    expect((contractValidator(worst, BRANCHES) as Error).message).toContain(RAN_OUT)
    const Any = s.array(s.number)
    ;(Any as any).schema.items = BRANCHES.items
    const run = M.func(Any, s.number, () => 1)
    await expect(run(worst)).rejects.toThrow()
  }, 20_000)

  test('checkExamples: an example that runs out proves nothing either way', () => {
    const found = checkExamples({ ...BRANCHES, examples: [worst], $counterexamples: [worst] })
    expect(found.map((f) => [f.kind, f.problem, f.reasons?.join()])).toEqual([
      ['example', 'unverifiable', `root: ${RAN_OUT}`],
      ['counterexample', 'unverifiable', `root: ${RAN_OUT}`],
    ])
  }, 20_000)
})

describe('large ordinary data earns its way', () => {
  test('work in proportion to the data passes, however much there is', () => {
    // over 100 million steps, so past the built-in base, for 60,000 values
    const kinds = { anyOf: times(800, (i) => ({ const: 'v' + i })) }
    const rows = times(60_000, () => 'v799')
    expect(ask(rows, { type: 'array', items: kinds })).toEqual([true, ''])
    // it was past the base: what it got beyond that, it earned
    expect(ask(rows, { type: 'array', items: kinds }, 100_000_000)[1]).toBe(`root: ${RAN_OUT}`)
  }, 30_000)
})

describe('nothing holds the thread', () => {
  // Only the time is judged. Some of these throw, as they did before there was a
  // budget: data too deep to walk, a Proxy that throws, a malformed schema (#5825).
  const soon = (name: string, run: () => unknown) => {
    const [got, ms] = timed(() => {
      try {
        return run()
      } catch (e) {
        return e
      }
    })
    if (ms > SOON) throw new Error(`${name}: ${ms.toFixed(0)} ms, answered ${String(got).slice(0, 80)}`)
  }
  const all = (name: string, data: any, schema: any) => {
    soon(`${name}, validate`, () => validate(data, schema, { budget: STEPS }))
    soon(`${name}, filter`, () => filter(data, schema, { budget: STEPS }))
    soon(`${name}, filter without validation`, () => filter(data, schema, { budget: STEPS, skipValidation: true }))
  }

  test('nested unions of every shape', () => {
    let seed = 7
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const pick = <T>(from: T[]): T => from[Math.floor(rnd() * from.length)]!
    const until = performance.now() + 2500
    let shapes = 0
    while (shapes < 400 && performance.now() < until) {
      shapes++
      const depth = pick([4, 14, 30]), via = pick(['properties', 'items', 'additionalProperties', 'mix'])
      const branchCount = pick([2, 2, 3, 10]), notes = pick([0, 0, 200]), wide = pick([0, 0, 300]), stepIn = pick([0, 0, 1, 2])
      const union = pick(['anyOf', 'oneOf', 'both']), beside = pick(['none', 'true', 'empty', 'one', 'full', 'mix'])
      const branch = pick(['none', 'true', 'empty', 'one', 'full', 'refine', 'mix'])
      const how = (h: string, inner: any): any =>
        h === 'mix' ? how(pick(['none', 'true', 'empty', 'one', 'full', 'refine']), inner)
        : h === 'none' ? undefined : h === 'true' ? true : h === 'empty' ? {}
        : h === 'one' ? { type: 'object', properties: { z: {} } } : h === 'refine' ? { required: ['z'] } : inner
      let schema: any = { type: 'object', properties: { z: {} } }
      let data: any = { z: 1, junk: 1 }
      for (let i = 0; i < depth; i++) {
        const way = via === 'mix' ? pick(['properties', 'items', 'additionalProperties']) : via
        let inner = schema
        for (let j = 0; j < stepIn; j++) {
          inner = { type: 'object', properties: { q: inner } }
          data = { q: data, z: 1 }
        }
        const put = (node: any) =>
          node === undefined ? {}
          : way === 'properties' ? { properties: { p: node, z: {}, ...dict(wide, (n) => 'w' + n, () => ({ type: 'number' })) } }
          : { [way]: node }
        const branches = () =>
          times(branchCount, (b) => ({
            ...put(how(branch, inner)),
            ...(b < branchCount - 1 && rnd() < 0.8 ? { required: ['no' + b] } : {}),
          }))
        schema = {
          type: way === 'items' ? 'array' : 'object',
          ...put(how(beside, inner)),
          ...(union !== 'oneOf' && { anyOf: branches() }),
          ...(union !== 'anyOf' && { oneOf: branches() }),
          ...(i > depth - 3 && dict(notes, (n) => 'x-' + n, (n) => n)),
        }
        data = way === 'items' ? [data] : { p: data, z: 1, junk: 2 }
      }
      all(JSON.stringify({ depth, via, branchCount, notes, wide, union, beside, branch, stepIn }), data, schema)
    }
    expect(shapes).toBeGreaterThan(50)
  }, 30_000)

  // two branches, so that filter strips and tries as well
  const either = (more: any) => ({ anyOf: [{ ...more, required: ['no'] }, more] })
  const sparse = (length = 4_294_967_295) => Object.assign(new Array(length), { 0: 1 })
  const ring: any = { list: [] }
  ring.me = ring
  ring.list.push(ring, ring)
  const deepRing: any = { type: 'object' }
  deepRing.properties = { me: deepRing }

  const LONG = 'x'.repeat(5_000_000)
  const DATA: Record<string, any> = {
    'an empty array of 4 billion': new Array(4_294_967_295),
    'a list of them': times(50, () => sparse()),
    '8 MB of bytes': new Uint8Array(8_000_000),
    'an object with 300,000 keys': dict(300_000, (i) => 'k' + i, (i) => i),
    'a list of 1 million': times(1_000_000, (i) => i),
    'a long string': LONG,
    'an object that holds itself': ring,
    'a Proxy with a length of NaN': new Proxy([], { get: (_, k) => (k === 'length' ? NaN : undefined) }),
    'a Proxy that throws': new Proxy({}, { ownKeys() { throw new Error('no') } }),
  }
  const SCHEMAS: Record<string, any> = {
    'left open': {},
    'items': { type: 'array', items: { type: 'number' } },
    'any keys': { type: 'object', additionalProperties: { type: 'number' } },
    'no other keys': { type: 'object', properties: { a: {} }, additionalProperties: false },
    'a cap on keys': { type: 'object', minProperties: 1, maxProperties: 1e9 },
    'a union': either({ type: ['object', 'array'], properties: { me: {} }, items: {} }),
    'unions inside': either({ items: either({ items: {} }), additionalProperties: either({}) }),
    'a schema that holds itself': deepRing,
  }
  for (const [name, data] of Object.entries(DATA)) {
    test(`data: ${name}`, () => {
      for (const [kind, schema] of Object.entries(SCHEMAS)) all(kind, data, schema)
    }, 30_000)
  }

  test('one object sent once and used a billion times', () => {
    let data: any = [1, 2, 3]
    let schema: any = { type: 'array', items: { type: 'number' } }
    for (let i = 0; i < 9; i++) {
      data = times(10, () => data)
      schema = { type: 'array', items: schema }
    }
    all('nested lists', data, schema)
    // it earns only what it holds, 90-odd values, so the built-in budget ends it too
    const [why, ms] = timed(() => ask(data, schema)[1])
    expect(why).toBe(`root: ${RAN_OUT}`)
    expect(ms).toBeLessThan(20_000)
  }, 60_000)

  // a schema can come from a stranger too, and by structured clone
  const HUGE: Record<string, [any, any]> = {
    'anyOf that claims 4 billion': [1, { anyOf: Object.assign(new Array(4_294_967_295), { 0: { type: 'string' } }) }],
    'oneOf that claims 4 billion': [1, { oneOf: Object.assign(new Array(4_294_967_295), { 0: { type: 'string' } }) }],
    'enum that claims 4 billion': [1, { enum: sparse() }],
    'type that claims 4 billion': [1, { type: Object.assign(new Array(4_294_967_295), { 0: 'string' }) }],
    'required that claims 4 billion': [{ a: 1 }, { type: 'object', required: Object.assign(new Array(4_294_967_295), { 0: 'a' }) }],
    'items that claim 4 billion': [[1], { type: 'array', items: Object.assign(new Array(4_294_967_295), { 0: {} }) }],
    '1 million branches': [times(100, () => 1), { type: 'array', items: { anyOf: times(1_000_000, () => ({ type: 'string' })) } }],
    '1 million properties': [times(100, () => ({})), { type: 'array', items: { type: 'object', properties: dict(1_000_000, (i) => 'p' + i, () => ({})) } }],
    '1 million required': [times(100, () => ({ a: 1 })), { type: 'array', items: { type: 'object', required: times(1_000_000, () => 'a') } }],
    'an enum of 1 million': [times(1000, () => 'x'), { type: 'array', items: { enum: times(1_000_000, (i) => i) } }],
    '1 million types': [times(1000, () => 'x'), { type: 'array', items: { type: times(1_000_000, () => 'number') } }],
  }
  for (const [name, [data, schema]] of Object.entries(HUGE)) {
    test(`schema: ${name}`, () => all(name, data, schema), 30_000)
  }
})

// The clock can't see one missing count among many. So here each kind of work
// has a case that is mostly that work, with a budget just under its cost, which
// must run out, and one just over, which must not. Every call of `work` in
// schema.ts was taken out in turn, and one of these failed each time. If you
// change what something costs, change the numbers.
describe('what each kind of work costs', () => {
  const N = 10_000
  const any = {}
  const object = { type: 'object' }
  const check = (data: any, schema: any) => (budget: number) => {
    let ranOut = false
    validate(data, schema, { budget, onError: (_, msg) => void (ranOut ||= msg === RAN_OUT) })
    return ranOut
  }
  const strip = (data: any, schema: any) => (budget: number) => {
    const got = filter(data, schema, { budget, skipValidation: true })
    return got instanceof Error && got.message.includes(RAN_OUT)
  }
  const words = (n: number, value: any = 1) => dict(n, (i) => 'k' + i, () => value)
  const held = () => Object.assign(new Array(4e9), dict(N, (i) => i * 1000, (i) => i))
  const nested = (depth: number): any =>
    depth
      ? { ...object, properties: { p: {}, z: {} }, anyOf: [{ required: ['no'] }, { properties: { p: nested(depth - 1) } }] }
      : any
  const deep = (depth: number): any => (depth ? { p: deep(depth - 1) } : { z: 1 })
  // unions in unions, all on one node
  const layers = (depth: number, union: string): any =>
    depth
      ? { properties: { z: any }, [union]: [layers(depth - 1, union)] }
      : { properties: words(300, object), [union]: [{ required: ['k0'] }] }

  // An array of 4 billion takes no memory; one of 1 to 50 million may take 8 bytes a place.
  const COSTS: Record<string, [atLeast: number, atMost: number, (budget: number) => boolean]> = {
    'the keys of an object': [19_000, 21_000, check(words(N), { ...object, additionalProperties: any })],
    'the bytes of a typed array': [900_000, 1_300_000, check(new Uint8Array(100_000), { ...object, additionalProperties: any })],
    'number keys that share a hash': [1_000_000, 50_000_000, check(dict(5000, ((keys) => (i) => keys[i])(clashing(5000)), () => 1), { ...object, additionalProperties: any })],
    'an enum': [99_000, 110_000, check(8 * N, { enum: times(80 * N, (i) => i) })],
    'a list of types': [9_900, 11_000, check(1, { type: times(N, () => 'number') })],
    'a list of types beside a union': [19_000, 21_000, check(1, { type: times(N, () => 'number'), anyOf: [any] })],
    'lists that are empty': [150_000, 160_000, check(times(1000, () => new Array(4e9)), { items: { type: 'array', items: any } })],
    'lists that are empty, in filter': [150_000, 160_000, strip(times(1000, () => new Array(4e9)), { items: { items: any } })],
    'making room for a long list': [93_000, 95_000, strip(new Array(3e6), { items: any })],
    'a list with few items': [20_000, 21_000, check(held(), { type: 'array', items: any })],
    'a list with few items, in filter': [20_000, 21_000, strip(held(), { items: any })],
    'a pattern': [99_000, 110_000, check('x'.repeat(160 * N), { type: 'string', pattern: '^x' })],
    'a format': [99_000, 110_000, check('a@' + 'x'.repeat(160 * N) + '.co', { type: 'string', format: 'email' })],
    'required': [9_900, 11_000, check({ a: 1 }, { ...object, required: times(N, () => 'a') })],
    'properties': [9_900, 11_000, check({}, { ...object, properties: words(N, any) })],
    'properties, the last one bad': [9_900, 11_000, check({ last: 1 }, { ...object, properties: { ...words(N, any), last: { type: 'string' } } })],
    'merging keywords': [29_000, 32_000, strip({}, { properties: any, anyOf: [dict(N, (i) => 'x-' + i, () => 1)] })],
    'merging properties': [49_000, 52_000, strip({}, { properties: words(N, any), anyOf: [{ properties: any }] })],
    'dropping what is forbidden': [9_900, 11_000, strip(times(N, () => 1), { items: any, anyOf: [{ type: 'string' }] })],
    'one oneOf candidate against another': [9_900, 11_000, strip({ a: words(N), junk: 1 }, { ...object, oneOf: [{ properties: { a: any }, additionalProperties: false }] })],
    'a union 100 objects deep': [65_000, 72_000, strip(deep(100), nested(100))],
    'finding which of 100 unions has a key': [120_000, 125_000, strip(words(300, any), layers(100, 'anyOf'))],
    'an anyOf in 200 others': [85_000, 92_000, strip({ z: 1 }, layers(200, 'anyOf'))],
    'a oneOf in 200 others': [145_000, 155_000, strip({ z: 1, k0: 1 }, layers(200, 'oneOf'))],
  }
  for (const [name, [atLeast, atMost, ranOut]] of Object.entries(COSTS)) {
    test(name, () => expect([ranOut(atLeast), ranOut(atMost)]).toEqual([true, false]))
  }
})
