import { describe, test, expect, afterEach } from 'bun:test'
import {
  validate,
  setPredicateEvaluator,
  getPredicateEvaluator,
  filter,
  s,
  type PredicateEvaluator,
  type PredicateScope,
  type JSONSchema,
} from './schema'
import { agentContract } from './contract'

/**
 * The `$predicate` keyword: progressive enhancement. A naive validator (no
 * evaluator registered) checks only the structural part; a predicate-aware one
 * (an evaluator injected via `setPredicateEvaluator`) also runs the computation.
 * The engine lives in the consumer (e.g. tjs-lang) — this library stays zero-dep,
 * so the test supplies its own tiny evaluator.
 */

// A minimal stand-in for tjs-lang's createPredicateEvaluator(): compile the
// cluster and run its LAST function. Real engines verify first (ReDoS/IO/fuel);
// here we only need to prove the wiring.
const testEvaluator: PredicateEvaluator = (source, value) => {
  const names = [...source.matchAll(/function\s+([A-Za-z_$][\w$]*)/g)].map(
    (m) => m[1]
  )
  const entry = names[names.length - 1]
  if (!entry) return false
  try {
    const fn = new Function(`${source}\n;return ${entry};`)()
    return fn(value) === true
  } catch {
    return false
  }
}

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
    setPredicateEvaluator(testEvaluator)
    expect(validate(4, evenSchema)).toBe(true)
    expect(validate(3, evenSchema)).toBe(false) // caught by $predicate
    expect(validate('x', evenSchema)).toBe(false) // still fails structural type
  })

  test('structural checks gate the predicate (type mismatch never reaches it)', () => {
    let called = 0
    setPredicateEvaluator((src, v) => {
      called++
      return testEvaluator(src, v)
    })
    validate('not a number', evenSchema)
    expect(called).toBe(0) // type failed first — predicate not consulted
    validate(2, evenSchema)
    expect(called).toBe(1)
  })

  test('reports predicate failures through onError', () => {
    setPredicateEvaluator(testEvaluator)
    const errors: string[] = []
    validate(3, evenSchema, (path, msg) => errors.push(`${path}: ${msg}`))
    expect(errors.some((e) => /Predicate/.test(e))).toBe(true)
  })

  test('$predicate on a nested property', () => {
    setPredicateEvaluator(testEvaluator)
    const schema: JSONSchema = {
      type: 'object',
      properties: { count: { type: 'number', $predicate: EVEN_SRC } },
    }
    expect(validate({ count: 2 }, schema)).toBe(true)
    expect(validate({ count: 5 }, schema)).toBe(false)
  })

  test('set/get/clear evaluator', () => {
    expect(getPredicateEvaluator()).toBe(null)
    const prev = setPredicateEvaluator(testEvaluator)
    expect(prev).toBe(null)
    expect(getPredicateEvaluator()).toBe(testEvaluator)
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

  test('an evaluator that takes two arguments works as it did', () => {
    setPredicateEvaluator(testEvaluator)
    expect(validate(4, { oneOf: [evenSchema, { type: 'string' }] })).toBe(true)
    expect(validate(3, { oneOf: [evenSchema, { type: 'string' }] })).toBe(false)
  })
})
