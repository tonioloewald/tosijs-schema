import { describe, test, expect, afterEach } from 'bun:test'
import {
  validate,
  setPredicateEvaluator,
  getPredicateEvaluator,
  filter,
  s,
  type PredicateEvaluator,
  type PredicateScope,
  type JSONSchema, setWarnings } from './schema'
import { agentContract, checkExamples, contractValidator, unenforcedKeywords } from './contract'
import { standInEvaluator } from './test-helpers'

/**
 * The `$predicate` keyword: progressive enhancement. A naive validator (no
 * evaluator registered) checks only the structural part; a predicate-aware one
 * (an evaluator injected via `setPredicateEvaluator`) also runs the computation.
 * The engine lives in the consumer (e.g. tjs-lang) — this library stays zero-dep,
 * so the tests use a stand-in (`standInEvaluator`).
 */

// entry `isEven` (last function); a couple of helpers to look real
const EVEN_SRC = `
function isInt(x) { return typeof x === 'number' && Number.isInteger(x) }
function isEven(x) { return isInt(x) && x % 2 === 0 }
`

const evenSchema: JSONSchema = { type: 'number', $predicate: EVEN_SRC }

afterEach(() => setPredicateEvaluator(null))

describe('$predicate keyword', () => {
  test('ignored when no evaluator is registered (naive: structure only)', () => {
    // structural type still applies...
    expect(validate(4, evenSchema)).toBe(true)
    expect(validate('x', evenSchema)).toBe(false) // not a number
    // ...but the computational part is skipped, so an odd number passes.
    expect(validate(3, evenSchema)).toBe(true)
  })

  test('runs the predicate once an evaluator is registered', () => {
    setPredicateEvaluator(standInEvaluator)
    expect(validate(4, evenSchema)).toBe(true)
    expect(validate(3, evenSchema)).toBe(false) // caught by $predicate
    expect(validate('x', evenSchema)).toBe(false) // still fails structural type
  })

  test('structural checks gate the predicate (type mismatch never reaches it)', () => {
    let called = 0
    setPredicateEvaluator((src, v) => {
      called++
      return standInEvaluator(src, v)
    })
    validate('not a number', evenSchema)
    expect(called).toBe(0) // type failed first — predicate not consulted
    validate(2, evenSchema)
    expect(called).toBe(1)
  })

  test('reports predicate failures through onError', () => {
    setPredicateEvaluator(standInEvaluator)
    const errors: string[] = []
    validate(3, evenSchema, (path, msg) => errors.push(`${path}: ${msg}`))
    expect(errors.some((e) => /Predicate/.test(e))).toBe(true)
  })

  test('$predicate on a nested property', () => {
    setPredicateEvaluator(standInEvaluator)
    const schema: JSONSchema = {
      type: 'object',
      properties: { count: { type: 'number', $predicate: EVEN_SRC } },
    }
    expect(validate({ count: 2 }, schema)).toBe(true)
    expect(validate({ count: 5 }, schema)).toBe(false)
  })

  test('the stand-in reads both forms tjs-lang specifies (#4582)', () => {
    setPredicateEvaluator(standInEvaluator)
    const says = ($predicate: string, value: unknown) => validate(value, { $predicate })
    expect(says('(cart) => cart.length >= 3', [1, 2, 3])).toBe(true) // one arrow
    expect(says('(cart) => cart.length >= 3;', [1])).toBe(false)
    expect(says('const MIN = 3\nfunction big(n) { return n >= MIN }', 3)).toBe(true) // a cluster
    expect(says('function no() { return false }\nfunction last(n) { return n > 0 }', 1)).toBe(true) // the LAST is the entry
    expect(says('(n) => n', 1)).toBe(false) // truthy is not `true`
    expect(says('(n) => n.a.b', 1)).toBe(false) // a throw is not either
    expect(says('not a function', 1)).toBe(false)
  })

  test('set/get/clear evaluator', () => {
    expect(getPredicateEvaluator()).toBe(null)
    const prev = setPredicateEvaluator(standInEvaluator)
    expect(prev).toBe(null)
    expect(getPredicateEvaluator()).toBe(standInEvaluator)
    setPredicateEvaluator(null)
    expect(getPredicateEvaluator()).toBe(null)
  })
})

describe('one validation, as its evaluator sees it (PredicateScope, #5796, #5797)', () => {
  /** Answers by the source: 'yes', 'no', or 'unjudged' with a reason. Keeps the scopes it is given. */
  const scopes: (PredicateScope | undefined)[] = []
  const bySource: PredicateEvaluator = (source, _value, scope) => {
    scopes.push(scope)
    if (source === 'unjudged' && scope) scope.refused = 'no engine for it'
    return source === 'yes'
  }
  const node = ($predicate: string): JSONSchema => ({ $predicate })
  const reasons = (value: unknown, schema: JSONSchema) => {
    const errors: string[] = []
    const valid = validate(value, schema, (path, message) => errors.push(`${path}: ${message}`))
    return { valid, errors }
  }

  test('every call of one validate() is given the same object, and the next validate() another', () => {
    setPredicateEvaluator(bySource)
    scopes.length = 0
    const schema: JSONSchema = {
      type: 'object',
      $predicate: 'yes',
      properties: {
        list: { type: 'array', items: node('yes') },
        either: { anyOf: [node('no'), node('yes')] },
        one: { oneOf: [node('no'), node('yes')] },
      },
    }
    const value = { list: [1, 2], either: 1, one: 1 }
    expect(validate(value, schema)).toBe(true)
    expect(scopes.length).toBe(7)
    expect(typeof scopes[0]).toBe('object')
    expect(new Set(scopes).size).toBe(1)
    validate(value, schema)
    expect(new Set(scopes).size).toBe(2)
    // a builder's own validate is a validation too
    scopes.length = 0
    const built = s.object({ n: s.number })
    ;(built.schema as JSONSchema).$predicate = 'yes'
    expect(built.validate({ n: 1 })).toBe(true)
    expect(scopes.length).toBe(1)
    expect(typeof scopes[0]).toBe('object')
  })

  test('a value that was not judged makes the validation false, with the path and the reason', () => {
    setPredicateEvaluator(bySource)
    expect(reasons({ a: 1 }, { type: 'object', properties: { a: node('unjudged') } })).toEqual({
      valid: false,
      errors: ['a: Not judged by its $predicate: no engine for it'],
    })
    // a predicate that ran and said no is reported as it was
    expect(reasons(1, node('no'))).toEqual({ valid: false, errors: ['root: Predicate mismatch'] })
  })

  test('it is an answer about the validation, and not a branch that did not match', () => {
    setPredicateEvaluator(bySource)
    const expected = {
      valid: false,
      errors: ['root: Not judged by its $predicate: no engine for it'],
    }
    // in each, the other branch matches: counted as a "no", the first would leave a valid value
    expect(reasons(1, { oneOf: [node('unjudged'), node('yes')] })).toEqual(expected)
    expect(reasons(1, { anyOf: [node('unjudged'), node('yes')] })).toEqual(expected)
    expect(reasons(1, { anyOf: [{ oneOf: [node('unjudged'), node('yes')] }, node('yes')] })).toEqual(expected)
    // an anyOf that has matched asks no further
    expect(validate(1, { anyOf: [node('yes'), node('unjudged')] })).toBe(true)
    expect(validate(1, { oneOf: [node('no'), node('yes')] })).toBe(true)
  })

  test('an evaluator that sets a reason and answers true has still not judged it', () => {
    setPredicateEvaluator((_source, _value, scope) => {
      if (scope) scope.refused = 'unsure'
      return true
    })
    expect(validate(1, node('any'))).toBe(false)
  })

  test('filter and agentContract say it too', () => {
    setPredicateEvaluator(bySource)
    const schema: JSONSchema = {
      oneOf: [{ type: 'object', $predicate: 'unjudged' }, { type: 'object' }],
    }
    const result = filter({ a: 1 }, schema)
    expect(result).toBeInstanceOf(Error)
    expect(result.message).toMatch(/Not judged by its \$predicate: no engine for it/)
    const refused = agentContract({ app: schema }).check('app', { a: 1 }, { root: 'app', proposed: { a: 1 } })
    expect(refused).toBeInstanceOf(Error)
    expect((refused as Error).message).toMatch(/Not judged by its \$predicate: no engine for it/)
  })

  test('a refusal inside a branch is reported at the outermost union, and stops there', () => {
    setPredicateEvaluator(bySource)
    scopes.length = 0
    const inBranch: JSONSchema = { type: 'object', properties: { a: node('unjudged') } }
    expect(
      reasons({ u: { a: 1 } }, { type: 'object', properties: { u: { anyOf: [inBranch, node('yes')] } } })
    ).toEqual({ valid: false, errors: ['u: Not judged by its $predicate: no engine for it'] })
    expect(scopes.length).toBe(1) // the 'yes' branch was not asked
  })

  test('filter: a branch nothing judged is an Error, never a quiet move to the next branch', () => {
    // two evaluators that can't judge: one refuses everything, one only `odd`
    const all: PredicateEvaluator = (_source, _value, scope) => {
      scope!.refused = 'refused'
      return false
    }
    const byValue: PredicateEvaluator = (_source, value, scope) => {
      if ((value as any).odd !== undefined) scope!.refused = 'refused'
      return true
    }
    const A = { type: 'object', $predicate: 'p', properties: { odd: {}, a: {} }, required: ['odd'], additionalProperties: false }
    const B = { type: 'object', properties: { a: { type: 'number' } }, required: ['a'], additionalProperties: false }
    for (const evaluator of [all, byValue]) {
      setPredicateEvaluator(evaluator)
      for (const key of ['anyOf', 'oneOf']) {
        for (const branches of [[A, B], [B, A]]) {
          for (const data of [{ odd: 'x', a: 1 }, { odd: 'x', a: 1, junk: 1 }]) {
            const nested = { type: 'object', properties: { u: { [key]: branches } } } as JSONSchema
            const direct = filter(data, { [key]: branches } as JSONSchema)
            // [B, A] under anyOf: B is judged, and fits, before A is asked
            if (key === 'anyOf' && branches[0] === B) {
              expect(direct).toEqual({ a: 1 })
              continue
            }
            expect(direct).toBeInstanceOf(Error)
            expect(direct.message).toBe('root: Not judged by its $predicate: refused')
            expect(filter({ u: data }, nested)).toBeInstanceOf(Error)
          }
        }
      }
    }
  })

  test('filter: a refusal about an extra it sheds is settled by the stripped data', () => {
    // each trial has its own scope, or the first refusal would stick
    setPredicateEvaluator((_source, value, scope) => {
      if ((value as any).junk !== undefined) scope!.refused = 'junk is not plain data'
      return true
    })
    const A: JSONSchema = { type: 'object', $predicate: 'p', properties: { a: { type: 'number' } }, required: ['a'] }
    for (const key of ['anyOf', 'oneOf']) {
      expect(filter({ a: 1, junk: 1 }, { [key]: [A, { type: 'string' }] })).toEqual({ a: 1 })
    }
    // once `junk` is gone A answers no, which leaves exactly one oneOf branch
    setPredicateEvaluator((_source, value, scope) => {
      if ((value as any).junk !== undefined) scope!.refused = 'junk is not plain data'
      return false
    })
    const B: JSONSchema = { type: 'object', properties: { a: { type: 'number' }, b: {} }, required: ['a'] }
    expect(filter({ a: 1, junk: 1 }, { oneOf: [A, B] })).toEqual({ a: 1 })
  })

  test('filter: oneOf does not prefer a roomier branch over one nothing judged', () => {
    setPredicateEvaluator(bySource)
    const A = { type: 'object', $predicate: 'unjudged', properties: { odd: {} }, required: ['odd'], additionalProperties: false }
    const B = { type: 'object', properties: { a: {}, b: {} }, required: ['a', 'b'], additionalProperties: false }
    // stripped to B the result is valid, and `odd` would be gone unsaid
    for (const oneOf of [[A, B], [B, A]]) {
      expect(filter({ odd: 1, a: 1, b: 1 }, { oneOf } as JSONSchema)).toBeInstanceOf(Error)
    }
  })

  test('filter: a branch valid only because an earlier one accepts the refused strip is still an Error', () => {
    setPredicateEvaluator((_source, _value, scope) => {
      scope!.refused = 'refused'
      return false
    })
    const X = { type: 'object', properties: { a: { type: 'number' }, b: { type: 'string' } } }
    const A = { type: 'object', $predicate: 'p', properties: { a: {}, odd: {} } }
    // stripped to A, `b` is gone and X accepts: `b` must not vanish unsaid
    const result = filter({ a: 1, b: 5, odd: 1 }, { anyOf: [X, A] } as JSONSchema)
    expect(result).toBeInstanceOf(Error)
    expect(result.message).toBe('root: Not judged by its $predicate: refused')
  })

  test('only `true` accepts', () => {
    for (const answer of [1, 'yes', {}, [], Promise.resolve(false), undefined, null, false]) {
      setPredicateEvaluator((() => answer) as any)
      expect(validate(1, node('p'))).toBe(false)
    }
    setPredicateEvaluator((async () => true) as any)
    expect(validate(1, node('p'))).toBe(false)
    setPredicateEvaluator(() => true)
    expect(validate(1, node('p'))).toBe(true)
  })

  test('a predicate is asked last, about a value the rest of its node accepts', () => {
    const asked: unknown[] = []
    setPredicateEvaluator((_source, value) => (asked.push(value), true))
    const $predicate = 'p'
    const refusedByStructure: [unknown, JSONSchema][] = [
      ['x'.repeat(20), { type: 'string', maxLength: 10, $predicate }],
      ['x', { type: 'string', pattern: '^y', $predicate }],
      ['x', { type: 'string', format: 'email', $predicate }],
      [5, { type: 'number', maximum: 1, $predicate }],
      [NaN, { type: 'number', $predicate }],
      [[1, 2, 3], { type: 'array', maxItems: 2, $predicate }],
      [['x'], { type: 'array', items: { type: 'number' }, $predicate }],
      [['x'], { type: 'array', items: [{ type: 'number' }], $predicate } as any],
      [{}, { type: 'object', required: ['a'], $predicate }],
      [{ a: 1 }, { type: 'object', additionalProperties: false, $predicate }],
      [{ a: 1 }, { type: 'object', maxProperties: 0, $predicate }],
      [{ a: 'x' }, { type: 'object', properties: { a: { type: 'number' } }, $predicate }],
      [{ a: 'x' }, { type: 'object', additionalProperties: { type: 'number' }, $predicate }],
    ]
    for (const [value, schema] of refusedByStructure) expect([schema, validate(value, schema)]).toEqual([schema, false])
    expect(asked).toEqual([])
    // and it IS asked once each arm accepts, whichever way the arm finishes
    const accepted: [unknown, JSONSchema][] = [
      ['x', { type: 'string', $predicate }],
      [1, { type: 'number', $predicate }],
      [[], { type: 'array', $predicate }],
      [[1], { type: 'array', items: { type: 'number' }, $predicate }],
      [[1], { type: 'array', items: [{ type: 'number' }], $predicate } as any],
      [{ a: 1 }, { type: 'object', properties: { a: { type: 'number' } }, $predicate }],
      [{ a: 1 }, { type: 'object', additionalProperties: true, $predicate }],
      [true, { $predicate }],
    ]
    for (const [value, schema] of accepted) expect(validate(value, schema)).toBe(true)
    expect(asked).toEqual(accepted.map(([value]) => value))
  })

  test('so a refusal cannot fail a union on a branch that structure rules out', () => {
    setPredicateEvaluator(bySource)
    const A: JSONSchema = { type: 'object', properties: { k: { const: 'a' } }, required: ['k'], $predicate: 'unjudged' }
    const B: JSONSchema = { type: 'object', properties: { k: { const: 'b' } }, required: ['k'] }
    for (const key of ['anyOf', 'oneOf']) {
      expect(validate({ k: 'b' }, { [key]: [A, B] })).toBe(true)
      expect(validate({ k: 'b' }, { [key]: [B, A] })).toBe(true)
      expect(validate({ k: 'a' }, { [key]: [A, B] })).toBe(false)
      expect(filter({ k: 'b', junk: 1 }, { [key]: [A, B] })).toEqual({ k: 'b' })
    }
  })

  test('oneOf: a bare `false` counts as no match, so only `scope.refused` closes the gap (CHANGELOG 1.15.0)', () => {
    const branches = (extra = {}): any[] => [
      { type: 'object', properties: { a: {} }, required: ['a'], $predicate: 'p', ...extra },
      { type: 'object', properties: { b: {} }, required: ['b'], ...extra },
    ]
    const open = { oneOf: branches() } as JSONSchema
    const both = { a: 1, b: 1 }
    const gate = (value: unknown, schema: JSONSchema) =>
      agentContract({ app: schema }).check('app', value, { root: 'app', proposed: value }) === true
    setPredicateEvaluator(() => true)
    expect([validate(both, open), gate(both, open)]).toEqual([false, false])
    // an evaluator that can't judge and doesn't say so: two matches look like one
    setPredicateEvaluator(() => false)
    expect([validate(both, open), gate(both, open)]).toEqual([true, true])
    // the documented limits of that, and the workaround
    expect(validate({}, open)).toBe(false)
    expect(validate(both, { oneOf: branches({ additionalProperties: false }) } as JSONSchema)).toBe(false)
    // one that says so
    setPredicateEvaluator((_source, _value, scope) => {
      scope!.refused = 'out of fuel'
      return false
    })
    expect([validate(both, open), gate(both, open)]).toEqual([false, false])
  })

  test('checkExamples: an entry nothing judged proves nothing, so it is unverifiable', () => {
    setPredicateEvaluator(bySource)
    const reasons = ['root: Not judged by its $predicate: no engine for it']
    expect(
      checkExamples({ $predicate: 'unjudged', examples: [1], $counterexamples: [2] })
    ).toEqual([
      { schemaPath: 'root', kind: 'example', index: 0, problem: 'unverifiable', reasons },
      { schemaPath: 'root', kind: 'counterexample', index: 0, problem: 'unverifiable', reasons },
    ])
    // structure settles it before the predicate is asked: the verdict stands
    expect(
      checkExamples({ type: 'number', $predicate: 'unjudged', examples: ['x'], $counterexamples: ['x'] })
    ).toEqual([
      { schemaPath: 'root', kind: 'example', index: 0, problem: 'rejected', reasons: ['root: Expected number'] },
    ])
    expect(checkExamples({ type: 'string', maxLength: 2, $predicate: 'unjudged', $counterexamples: ['long'] })).toEqual([])
    // a predicate that ran and said no still counts as a refusal
    expect(checkExamples({ $predicate: 'no', $counterexamples: [2] })).toEqual([])
  })

  test('an evaluator that takes two arguments works as it did', () => {
    setPredicateEvaluator(standInEvaluator)
    expect(validate(4, { oneOf: [evenSchema, { type: 'string' }] })).toBe(true)
    expect(validate(3, { oneOf: [evenSchema, { type: 'string' }] })).toBe(false)
  })
})

describe('null and undefined are the type\'s business, never the predicate\'s (board #5864)', () => {
  const NOT_NULL = '(v) => v !== null && v !== undefined'

  test('with no type, nothing settles them, so they pass unasked', () => {
    let asked = 0
    setPredicateEvaluator((source, value, scope) => (asked++, standInEvaluator(source, value, scope)))
    for (const v of [null, undefined]) expect(validate(v, { $predicate: NOT_NULL })).toBe(true)
    expect(asked).toBe(0)
    // a type settles them
    for (const v of [null, undefined]) expect(validate(v, { type: 'string', $predicate: NOT_NULL })).toBe(false)
    expect(asked).toBe(0)
    expect(validate('x', { type: 'string', $predicate: NOT_NULL })).toBe(true)
  })

  test('the gap is reported, and a gate refuses to be built on it', () => {
    setPredicateEvaluator(standInEvaluator)
    expect(unenforcedKeywords({ $predicate: NOT_NULL }).join()).toContain('null/undefined')
    expect(() => agentContract({ a: { $predicate: NOT_NULL } })).toThrow('add an explicit type')
    expect(unenforcedKeywords({ type: 'string', $predicate: NOT_NULL })).toEqual([])
  })

  // #5888: null skips the check, so the gates refuse a schema that lets it in
  // by accident, and accept one that says it may
  const P = { $predicate: NOT_NULL }
  const STR = { type: 'string' }
  const byAccident: Record<string, any> = {
    'an untyped branch': { anyOf: [STR, {}], ...P },
    'a branch that is true': { anyOf: [STR, true], ...P },
    'an untyped branch of a oneOf': { oneOf: [STR, { title: 'anything' }], ...P },
    'an untyped branch, two unions down': { anyOf: [STR, { anyOf: [{ type: 'number' }, {}] }], ...P },
    'both unions, each open': { anyOf: [STR, {}], oneOf: [STR, {}], ...P },
    'further into the schema': { type: 'object', properties: { a: { anyOf: [STR, {}], ...P } } },
  }
  const onPurpose: Record<string, any> = {
    'a type that lists null': { type: ['string', 'null'], ...P },
    'type null': { type: 'null', ...P },
    'an enum that lists null': { enum: ['a', null], ...P },
    'const null': { const: null, ...P },
    'a branch that is null': { anyOf: [STR, { type: 'null' }], ...P },
    'a null branch beside an untyped one': { anyOf: [{ type: 'null' }, {}], ...P },
  }
  const refusesNull: Record<string, any> = {
    'a type beside the union': { type: 'string', anyOf: [STR, {}], ...P },
    'typed branches': { anyOf: [STR, { type: 'number' }], ...P },
    'an enum without null': { enum: ['a', 'b'], ...P },
    'a const beside an open union': { const: 'a', anyOf: [STR, {}], ...P },
    'two untyped branches of a oneOf': { oneOf: [{}, {}], ...P },
    'a branch that is false': { anyOf: [STR, false], ...P },
  }
  const never = () => false
  for (const [name, schema] of Object.entries(byAccident)) {
    test(`refused: ${name}`, () => {
      expect(unenforcedKeywords(schema).join()).toContain('null gets in without being asked')
      expect(() => agentContract({ x: schema })).toThrow('null gets in')
      expect(contractValidator('a', schema)).toBeInstanceOf(Error)
    })
  }
  for (const [name, schema] of Object.entries({ ...onPurpose, ...refusesNull })) {
    test(`accepted: ${name}`, () => {
      expect(unenforcedKeywords(schema)).toEqual([])
      const prev = setPredicateEvaluator(never)
      try {
        // what the lint says about null has to be what validate does
        expect([name, validate(null, schema)]).toEqual([name, name in onPurpose])
        expect(contractValidator(null, schema) === true).toBe(name in onPurpose)
        expect(agentContract({ x: schema })).toBeDefined()
      } finally {
        setPredicateEvaluator(prev)
      }
    })
  }
  // s.undefined is `type: 'null'` with a mark, and does not let null in
  test('an s.undefined branch is not one that names null', () => {
    const schema: any = { ...s.union([s.string, s.undefined, s.any] as any).schema, ...P }
    expect(unenforcedKeywords(schema).join()).toContain('null gets in')
    expect(contractValidator(null, schema)).toBeInstanceOf(Error)
    expect(contractValidator(null, { type: '', ...P } as any)).toBeInstanceOf(Error)
    expect(contractValidator(null, { anyOf: [STR, { type: '' }], ...P } as any)).toBeInstanceOf(Error)
  })
  test('over random schemas, the lint reports null exactly when validate lets it in unnamed', () => {
    let seed = 11
    const below = (n: number) => {
      seed = (seed + 0x6d2b79f5) | 0
      const mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      return ((mixed ^ (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ (mixed >>> 14)) >>> 0) % n
    }
    const TYPES = ['string', 'null', ['string', 'null'], ['string', 'number'], 'object']
    const make = (depth: number): any => {
      const kind = below(depth ? 12 : 7)
      if (kind === 0) return true
      if (kind === 1) return below(2) ? {} : { title: 'anything' }
      if (kind === 2) return { type: 'null', 'x-tjs-undefined': true }
      if (kind === 3) return { enum: below(2) ? ['a', null] : ['a'] }
      if (kind === 4) return { const: below(2) ? null : 'a' }
      if (kind < 7) return { type: TYPES[below(5)] }
      const branches = () => Array.from({ length: 1 + below(3) }, () => make(depth - 1))
      return {
        ...(kind !== 7 && { anyOf: branches() }),
        ...((kind === 7 || kind === 8) && { oneOf: branches() }),
        ...(kind === 9 && { type: TYPES[below(5)] }),
        ...(kind === 10 && { enum: ['a', null] }),
      }
    }
    // null gets in, and something it gets in by says null
    const named = (schema: any): boolean =>
      typeof schema === 'object' &&
      validate(null, schema) &&
      (['type', 'const', 'enum'].some((key) => key in schema && validate(null, { [key]: schema[key] })) ||
        [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])].some(named))
    const seen = { reported: 0, named: 0, refused: 0 }
    setWarnings(false)
    for (let i = 0; i < 20_000; i++) {
      const schema = { ...make(3), ...P }
      if (Object.keys(schema).length < 2 || 'title' in schema) continue // no type at all: reported as that
      const reported = unenforcedKeywords(schema).some((found) => found.startsWith('root.$predicate (null'))
      const { $predicate, ...rest } = schema as any
      const getsIn = validate(null, rest)
      if (reported !== (getsIn && !named(rest))) throw new Error(`${reported ? 'reported' : 'not reported'}: ${JSON.stringify(schema)}`)
      seen[reported ? 'reported' : getsIn ? 'named' : 'refused']++
    }
    setWarnings(true)
    for (const count of Object.values(seen)) expect(count).toBeGreaterThan(500) // all three ways
  })
  test('an accidental way in is real: validate accepts null unasked', () => {
    const prev = setPredicateEvaluator(never)
    try {
      for (const [name, schema] of Object.entries(byAccident)) {
        const value = schema.properties ? { a: null } : null
        expect([name, validate(value, schema)]).toEqual([name, true])
      }
    } finally {
      setPredicateEvaluator(prev)
    }
  })
})
