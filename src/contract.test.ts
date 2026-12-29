import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import { s, validate, filter, setPredicateEvaluator, ENFORCED_KEYWORDS } from './schema'
import {
  agentContract,
  checkExamples,
  contractValidator,
  unenforcedKeywords,
  KEYWORD_SHAPES,
  CONSTRAINT_DOMAINS,
} from './contract'
import { unsampledBadArray, standInEvaluator } from './test-helpers'

const orderSchema = {
  type: 'object',
  properties: {
    item: { type: 'string' },
    qty: { type: 'number' },
  },
  required: ['item', 'qty'],
  examples: [
    { item: 'kumquat', qty: 3 },
    { item: 'fig', qty: 1 },
  ],
  $counterexamples: [
    { item: 'kumquat' }, // missing qty
    { item: 42, qty: 1 }, // wrong type
    'not even an object',
  ],
}

// --- 1. EXTENSION-KEY PASSTHROUGH (the documented guarantee) ---
describe('$-prefixed extension keys pass through validate untouched', () => {
  test('unknown $ keys and examples/$counterexamples never affect the verdict', () => {
    const schema = {
      ...orderSchema,
      $exercise: [{ write: 'whatever' }],
      $totallyMadeUp: { nested: true },
    }
    expect(validate({ item: 'plum', qty: 2 }, schema)).toBeTrue()
    expect(validate({ item: 'plum' }, schema)).toBeFalse()
  })

  test('validate does not mutate the schema object', () => {
    const schema = { ...orderSchema, $custom: [1, 2, 3] }
    const before = JSON.stringify(schema)
    validate({ item: 'plum', qty: 2 }, schema)
    validate('garbage', schema)
    expect(JSON.stringify(schema)).toBe(before)
  })
})

// --- 2. AGENT CONTRACT ADAPTER ---
describe('agentContract — the blessed seam adapter', () => {
  const contract = agentContract({ 'app.order': orderSchema })

  test('no proposal (write outside any contracted root) passes', () => {
    expect(contract.check('app.scratch', 'anything')).toBe(true)
  })

  test('a proposal for an uncontracted root passes', () => {
    expect(
      contract.check('other.thing', 1, { root: 'other.thing', proposed: 1 })
    ).toBe(true)
  })

  test('a valid whole-root proposal passes; the leaf value is ignored', () => {
    expect(
      contract.check('app.order.qty', 'leaf ignored', {
        root: 'app.order',
        proposed: { item: 'yuzu', qty: 2 },
      })
    ).toBe(true)
  })

  test('a violating proposal returns an Error naming the path and reasons', () => {
    const verdict = contract.check('app.order.qty', 'x', {
      root: 'app.order',
      proposed: { item: 'yuzu', qty: 'x' },
    })
    expect(verdict).toBeInstanceOf(Error)
    expect((verdict as Error).message).toContain(
      'contract violation at app.order.qty'
    )
    expect((verdict as Error).message).toContain('qty')
  })

  test('deep-edit judged in root context: missing required sibling refused', () => {
    const docs = agentContract({
      'wp.docs': s.array(s.object({ title: s.string, body: s.string })),
    })
    const verdict = docs.check('wp.docs[0]', { title: 'orphan' }, {
      root: 'wp.docs',
      proposed: [{ title: 'orphan' }],
    })
    expect(verdict).toBeInstanceOf(Error)
    expect((verdict as Error).message).toContain('Missing body')
  })

  test('strict by default: a bad item at an unsampled index is still refused', () => {
    const gate = agentContract({
      'app.nums': { type: 'array', items: { type: 'number' } },
    })
    const proposed = unsampledBadArray()
    expect(
      gate.check('app.nums', proposed, { root: 'app.nums', proposed })
    ).toBeInstanceOf(Error)
    // opting out of strictness restores sampled (gappy) validation
    const sampled = agentContract(
      { 'app.nums': { type: 'array', items: { type: 'number' } } },
      { strict: false }
    )
    expect(
      sampled.check('app.nums', proposed, { root: 'app.nums', proposed })
    ).toBe(true)
  })

  test('describe() returns plain serializable JSON, builders unwrapped', () => {
    const built = agentContract({
      'app.user': s.object({ name: s.string.min(1) }),
      'app.order': orderSchema,
    })
    const described = built.describe()
    expect(described['app.user']).toEqual({
      type: 'object',
      properties: { name: { type: 'string', minLength: 1 } },
      required: ['name'],
      additionalProperties: false,
    })
    // round-trips as JSON — nothing but data in there
    expect(JSON.parse(JSON.stringify(described))).toEqual(described)
    // examples and $counterexamples travel with the contract
    expect((described['app.order'] as any).examples.length).toBe(2)
    expect((described['app.order'] as any).$counterexamples.length).toBe(3)
  })

  test('mutating describe() output cannot disarm the gate', () => {
    const gate = agentContract({ 'app.order': orderSchema })
    const desc = gate.describe()
    ;(desc['app.order'] as any).required = []
    delete desc['app.order']
    const verdict = gate.check('app.order', {}, {
      root: 'app.order',
      proposed: {},
    })
    expect(verdict).toBeInstanceOf(Error)
    expect((verdict as Error).message).toContain('Missing item')
  })

  test('mutating the schema passed to agentContract cannot disarm the gate', () => {
    const live = JSON.parse(JSON.stringify(orderSchema))
    const gate = agentContract({ 'app.order': live })
    live.required = []
    live.properties.qty.type = 'string'
    const verdict = gate.check('app.order', {}, {
      root: 'app.order',
      proposed: { item: 'plum', qty: 'not a number' },
    })
    expect(verdict).toBeInstanceOf(Error)
    // builders share .schema too — same guarantee
    const built = s.object({ n: s.number })
    const builtGate = agentContract({ 'app.b': built })
    ;(built.schema as any).required = []
    expect(
      builtGate.check('app.b', {}, { root: 'app.b', proposed: {} })
    ).toBeInstanceOf(Error)
  })

  test('schemas using keywords validate does not enforce are refused at construction', () => {
    expect(() =>
      agentContract({ 'app.x': { type: 'number', not: { const: 5 } } })
    ).toThrow('not')
    expect(() =>
      agentContract({ 'app.x': { type: 'object', allOf: [{ type: 'object' }] } })
    ).toThrow('allOf')
    expect(() =>
      agentContract({ 'app.x': { type: 'string', patternProperties: {} } as any })
    ).toThrow('patternProperties')
    // nested occurrences are found too, with their schema path named
    expect(() =>
      agentContract({
        'app.x': {
          type: 'object',
          properties: { deep: { allOf: [{ type: 'number' }] } },
        },
      })
    ).toThrow('root.properties.deep.allOf')
    // enforced keywords (anyOf, $predicate, plain constraints) still pass
    expect(() =>
      agentContract({
        'app.ok': {
          anyOf: [{ type: 'string' }, { type: 'number', minimum: 0 }],
        },
      })
    ).not.toThrow()
    // 1.8.0: oneOf and exclusive* are enforced now, so the gate ACCEPTS them
    // (they used to be refused as unenforced keywords)
    const g = agentContract({
      'app.shape': { oneOf: [{ type: 'string' }, { type: 'number' }] },
      'app.pos': { type: 'number', exclusiveMinimum: 0 },
    })
    expect(g.check('app.pos', 0, { root: 'app.pos', proposed: 0 })).toBeInstanceOf(Error)
    expect(g.check('app.pos', 0, { root: 'app.pos', proposed: 5 })).toBe(true)
  })

  test('a contracted-root write without a proposal fails closed (protocol breach)', () => {
    const gate = agentContract({ 'app.order': orderSchema })
    const atRoot = gate.check('app.order', { item: 'x', qty: 1 })
    expect(atRoot).toBeInstanceOf(Error)
    expect((atRoot as Error).message).toContain('without a proposal')
    // sub-path writes, dot- and bracket-style, breach too
    expect(gate.check('app.order.qty', 5)).toBeInstanceOf(Error)
    const docs = agentContract({ 'wp.docs': { type: 'array' } })
    expect(gate.check('app.order[0]', 5)).toBeInstanceOf(Error)
    expect(docs.check('wp.docs[2].title', 'x')).toBeInstanceOf(Error)
    // a sibling that merely shares the root as a prefix is NOT contracted
    expect(gate.check('app.orders', 5)).toBe(true)
  })

  test('a mismatched or uncontracted proposal.root cannot disarm the gate', () => {
    const gate = agentContract({ 'app.order': orderSchema })
    // bogus root for a contracted write
    const bogus = gate.check('app.order.qty', 'x', {
      root: 'app.bogus',
      proposed: 'anything',
    })
    expect(bogus).toBeInstanceOf(Error)
    expect((bogus as Error).message).toContain("'app.bogus'")
    // near-miss root string
    expect(
      gate.check('app.order.qty', 'x', {
        root: 'app.orderX',
        proposed: 'anything',
      })
    ).toBeInstanceOf(Error)
    // the matching root still validates normally
    expect(
      gate.check('app.order.qty', 2, {
        root: 'app.order',
        proposed: { item: 'plum', qty: 2 },
      })
    ).toBe(true)
  })

  test('a write ABOVE a contracted root fails closed without a proposal for it', () => {
    const gate = agentContract({ 'app.order': orderSchema })
    // ancestor write, no proposal: would replace the contracted subtree
    const clobber = gate.check('app', { order: { garbage: true } })
    expect(clobber).toBeInstanceOf(Error)
    expect((clobber as Error).message).toContain('without a proposal')
    // ancestor write with an uncontracted proposal.root breaches too
    expect(
      gate.check('app', { order: {} }, { root: 'app.other', proposed: {} })
    ).toBeInstanceOf(Error)
    // ancestor write WITH a proposal for the affected root is judged normally
    expect(
      gate.check(
        'app',
        { order: { item: 'plum', qty: 2 } },
        { root: 'app.order', proposed: { item: 'plum', qty: 2 } }
      )
    ).toBe(true)
    expect(
      gate.check(
        'app',
        { order: { item: 'plum' } },
        { root: 'app.order', proposed: { item: 'plum' } }
      )
    ).toBeInstanceOf(Error)
  })

  test('formats validate does not enforce are refused at construction', () => {
    expect(() =>
      agentContract({ 'app.x': { type: 'string', format: 'hostname' } })
    ).toThrow("format:'hostname'")
    // enforced formats pass
    expect(() =>
      agentContract({ 'app.x': { type: 'string', format: 'email' } })
    ).not.toThrow()
  })

  test('the gate refuses smuggled extra keys (additionalProperties: false)', () => {
    const gate = agentContract({ 'app.user': s.object({ name: s.string }) })
    const verdict = gate.check('app.user', {}, {
      root: 'app.user',
      proposed: { name: 'x', evil: { anything: true } },
    })
    expect(verdict).toBeInstanceOf(Error)
    expect((verdict as Error).message).toContain('Unexpected evil')
  })

  test('prototype-named keys cannot be smuggled through the gate', () => {
    const gate = agentContract({ 'app.u': s.object({ a: s.number }) })
    const verdict = gate.check('app.u', {}, {
      root: 'app.u',
      proposed: { a: 1, constructor: { evil: true } },
    })
    expect(verdict).toBeInstanceOf(Error)
    expect((verdict as Error).message).toContain('Unexpected constructor')
  })

  test('an ancestor write spanning several contracted roots is refused', () => {
    const gate = agentContract({
      'app.order': s.object({ qty: s.number }),
      'app.user': s.object({ name: s.string }),
    })
    // one proposal cannot cover both roots the write replaces
    const verdict = gate.check(
      'app',
      { order: { qty: 1 }, user: 12345 },
      { root: 'app.order', proposed: { qty: 1 } }
    )
    expect(verdict).toBeInstanceOf(Error)
    expect((verdict as Error).message).toContain("'app.user'")
    expect((verdict as Error).message).toContain('decompose')
  })

  test('the empty write path is an ancestor of every contracted root', () => {
    const gate = agentContract({ 'app.order': orderSchema })
    const verdict = gate.check('', { app: { order: 'clobbered' } })
    expect(verdict).toBeInstanceOf(Error)
    expect((verdict as Error).message).toContain('without a proposal')
  })

  test('nested contracted roots are refused at construction', () => {
    expect(() =>
      agentContract({
        'app.order': orderSchema,
        'app.order.qty': { type: 'number' },
      })
    ).toThrow('nested under')
  })

  test('uncapped tuple items are refused at construction; s.tuple passes', () => {
    expect(() =>
      agentContract({
        'app.t': {
          type: 'array',
          items: [{ type: 'number' }, { type: 'number' }],
        },
      })
    ).toThrow('tuple without maxItems')
    expect(() =>
      agentContract({
        'app.t': {
          type: 'array',
          items: [{ type: 'number' }, { type: 'number' }],
          additionalItems: false,
        },
      })
    ).toThrow('additionalItems')
    // the builder emits min/maxItems = tuple length, so it constructs fine
    expect(() =>
      agentContract({ 'app.t': s.tuple([s.number, s.number]) })
    ).not.toThrow()
  })

  test('a contracted $predicate with no registered evaluator refuses writes', () => {
    const gate = agentContract({
      'app.n': { type: 'number', $predicate: '(n) => n > 100' },
    })
    const closed = gate.check('app.n', 5, { root: 'app.n', proposed: 5 })
    expect(closed).toBeInstanceOf(Error)
    expect((closed as Error).message).toContain('no evaluator is registered')
    // with an evaluator, the predicate settles it
    const prev = setPredicateEvaluator(standInEvaluator)
    try {
      expect(gate.check('app.n', 5, { root: 'app.n', proposed: 5 })).toBeInstanceOf(Error)
      expect(gate.check('app.n', 500, { root: 'app.n', proposed: 500 })).toBe(true)
    } finally {
      setPredicateEvaluator(prev)
    }
  })

  test('boolean schemas are enforced: false forbids, true allows', () => {
    // `properties: { key: false }` is the standard "this key is forbidden" idiom
    const gate = agentContract({
      'app.x': {
        type: 'object',
        properties: { allowed: { type: 'number' }, forbidden: false },
        required: ['allowed'],
        additionalProperties: false,
      },
    })
    expect(
      gate.check('app.x', 0, { root: 'app.x', proposed: { allowed: 1 } })
    ).toBe(true)
    const verdict = gate.check('app.x', 0, {
      root: 'app.x',
      proposed: { allowed: 1, forbidden: 666 },
    })
    expect(verdict).toBeInstanceOf(Error)
    // a root-level `false` contract refuses every write (deliberate lock)
    const locked = agentContract({ 'app.locked': false })
    expect(
      locked.check('app.locked', 1, { root: 'app.locked', proposed: 1 })
    ).toBeInstanceOf(Error)
  })

  test('unknown keywords — typos, unimplemented spec keys — are refused at construction', () => {
    expect(() =>
      agentContract({ 'app.x': { type: 'number', minumum: 5 } as any })
    ).toThrow('minumum')
    expect(() =>
      agentContract({
        'app.x': { type: 'string', contentEncoding: 'base64' } as any,
      })
    ).toThrow('contentEncoding')
    expect(() =>
      agentContract({ 'app.x': { $dynamicRef: '#thing' } as any })
    ).toThrow('$dynamicRef')
    // annotations and x-* extension keys remain legal
    expect(() =>
      agentContract({
        'app.ok': {
          type: 'number',
          title: 'fine',
          description: 'fine',
          default: 1,
          'x-custom': true,
        },
      })
    ).not.toThrow()
  })

  test('an invalid pattern regex is refused at construction, and validate fails closed on it', () => {
    expect(() =>
      agentContract({ 'app.p': { type: 'string', pattern: '(' } })
    ).toThrow('invalid regex')
    // validate itself must not throw — it fails closed
    expect(validate('abc', { type: 'string', pattern: '[' })).toBeFalse()
  })

  test('constraints that could never match are refused at construction', () => {
    expect(() =>
      agentContract({ 'app.c': { const: { deep: true } } as any })
    ).toThrow('non-primitive')
    expect(() =>
      agentContract({ 'app.e': { enum: [1, { deep: true }] } as any })
    ).toThrow('non-primitive')
    // multi-type arrays are enforced with union semantics since 1.6.0 —
    // legal in a gate, and the gate actually enforces the union
    const mt = agentContract({ 'app.m': { type: ['string', 'number'] } })
    expect(mt.check('app.m', 0, { root: 'app.m', proposed: 5 })).toBe(true)
    expect(mt.check('app.m', 0, { root: 'app.m', proposed: 'x' })).toBe(true)
    expect(
      mt.check('app.m', 0, { root: 'app.m', proposed: true })
    ).toBeInstanceOf(Error)
    // [T, 'null'] (what .optional emits) stays legal
    expect(() =>
      agentContract({ 'app.opt': { type: ['string', 'null'] } })
    ).not.toThrow()
  })

  test('typeless constraints are refused at construction (null/mismatched primitives bypass them)', () => {
    // the B1 shape: typeless applicators — validate(null, …) would be true
    expect(() =>
      agentContract({
        'app.user': {
          properties: { name: { type: 'string' } },
          required: ['name'],
          additionalProperties: false,
        },
      })
    ).toThrow('add an explicit type')
    // same class: typeless string/numeric constraints, $predicate
    expect(() => agentContract({ 'app.a': { minLength: 5 } })).toThrow('add an explicit type')
    expect(() => agentContract({ 'app.c': { $predicate: '(n) => n > 0' } })).toThrow('add an explicit type')
    // const, enum and anyOf constrain before the null early-out — they stay legal
    expect(() => agentContract({ 'app.d': { const: 5 } })).not.toThrow()
    expect(() => agentContract({ 'app.b': { enum: ['a'] } })).not.toThrow()
    expect(() => agentContract({ 'app.b': { enum: ['a'], minLength: 1 } })).not.toThrow()
    expect(() =>
      agentContract({ 'app.e': { anyOf: [{ type: 'string' }] } })
    ).not.toThrow()
  })

  test('malformed keyword value shapes are refused at construction', () => {
    expect(() => agentContract({ 'app.x': { anyOf: {} } as any })).toThrow('anyOf')
    expect(() =>
      agentContract({ 'app.x': { type: 'object', required: 42 } as any })
    ).toThrow('array of strings')
    expect(() =>
      agentContract({ 'app.x': { type: 'object', required: 'name' } as any })
    ).toThrow('array of strings')
    expect(() =>
      agentContract({ 'app.x': { type: 'number', minimum: 'low' } as any })
    ).toThrow('must be a finite number')
    expect(() =>
      agentContract({ 'app.x': { type: 'object', properties: [] } as any })
    ).toThrow('properties')
  })

  test('cross-type dead constraints are refused at construction', () => {
    expect(() =>
      agentContract({ 'app.x': { type: 'number', minLength: 5 } })
    ).toThrow('never applies')
    expect(() =>
      agentContract({ 'app.x': { type: 'string', minimum: 5 } })
    ).toThrow('never applies')
    expect(() =>
      agentContract({ 'app.x': { type: 'object', items: { type: 'number' } } })
    ).toThrow('never applies')
  })

  test('a gate advertising an enum refuses null unless the enum lists it', () => {
    const gate = agentContract({
      x: { type: ['null', 'string'], enum: ['a', 'b'] },
    })
    expect(gate.check('x', null, { root: 'x', proposed: null })).toBeInstanceOf(Error)
    expect(gate.check('x', 'a', { root: 'x', proposed: 'a' })).toBe(true)
    const nullable = agentContract({
      x: { type: ['null', 'string'], enum: ['a', null] },
    })
    expect(nullable.check('x', null, { root: 'x', proposed: null })).toBe(true)
  })

  test('sibling constraints beside anyOf/const are enforced by the gate', () => {
    const g1 = agentContract({ r: { const: 'ab', minLength: 5 } })
    expect(g1.check('r', 0, { root: 'r', proposed: 'ab' })).toBeInstanceOf(Error)
    const g2 = agentContract({ r: { anyOf: [{ type: 'string' }], maxLength: 2 } })
    expect(g2.check('r', 0, { root: 'r', proposed: 'xxxx' })).toBeInstanceOf(Error)
    expect(g2.check('r', 0, { root: 'r', proposed: 'xx' })).toBe(true)
  })

  test('a NESTED $predicate with no evaluator also refuses writes', () => {
    const gate = agentContract({
      'app.o': {
        type: 'object',
        properties: { n: { type: 'number', $predicate: '(n) => n > 0' } },
      },
    })
    const verdict = gate.check('app.o', 0, {
      root: 'app.o',
      proposed: { n: 5 },
    })
    expect(verdict).toBeInstanceOf(Error)
    expect((verdict as Error).message).toContain('no evaluator is registered')
  })

  test('malformed child nodes are refused as not-a-schema at construction', () => {
    expect(() =>
      agentContract({
        'app.x': { type: 'object', properties: { a: 42 } } as any,
      })
    ).toThrow('not a schema')
  })

  test('check() never throws — even a throwing predicate evaluator fails closed', () => {
    const gate = agentContract({
      'app.n': { type: 'number', $predicate: '(n) => n > 0' },
    })
    const prev = setPredicateEvaluator(() => {
      throw new Error('evaluator exploded')
    })
    try {
      const verdict = gate.check('app.n', 5, { root: 'app.n', proposed: 5 })
      expect(verdict).toBeInstanceOf(Error)
      expect((verdict as Error).message).toContain('internal validation error')
    } finally {
      setPredicateEvaluator(prev)
    }
  })

  test("a root literally named '__proto__' is a first-class contracted root", () => {
    const gate = agentContract({
      ['__proto__']: {
        type: 'object',
        properties: { x: { type: 'number' } },
        required: ['x'],
        additionalProperties: false,
      },
      ['constructor']: { type: 'number' },
    })
    // the roots exist — not silently dropped by prototype assignment
    const described = gate.describe()
    expect(Object.getOwnPropertyNames(described)).toContain('__proto__')
    expect(Object.getOwnPropertyNames(described)).toContain('constructor')
    // and they gate: no proposal = breach, bad proposal = violation
    expect(gate.check('__proto__.x', 'evil')).toBeInstanceOf(Error)
    expect(
      gate.check('__proto__', 0, { root: '__proto__', proposed: { x: 'bad' } })
    ).toBeInstanceOf(Error)
    expect(
      gate.check('__proto__', 0, { root: '__proto__', proposed: { x: 1 } })
    ).toBe(true)
    expect(
      gate.check('constructor', 0, { root: 'constructor', proposed: 7 })
    ).toBe(true)
  })

  test('drift guard: every enforced keyword has a construction-time shape check', () => {
    const shapeKeys = new Set(KEYWORD_SHAPES.map(([key]) => key))
    const domainKeys = new Set(CONSTRAINT_DOMAINS.map(([key]) => key))
    for (const keyword of ENFORCED_KEYWORDS) {
      // const accepts any JSON value and x-tjs-undefined is a boolean marker
      // consumed by the walk directly — everything else must be shape-checked
      if (keyword === 'const' || keyword === 'x-tjs-undefined') continue
      expect(shapeKeys.has(keyword)).toBeTrue()
    }
    // every domain-restricted keyword is itself an enforced keyword
    for (const keyword of domainKeys) {
      expect(ENFORCED_KEYWORDS.has(keyword)).toBeTrue()
    }
  })

  test('a whole-root delete (proposed: undefined) fails closed', () => {
    const gate = agentContract({ 'app.order': orderSchema })
    expect(
      gate.check('app.order', undefined, {
        root: 'app.order',
        proposed: undefined,
      })
    ).toBeInstanceOf(Error)
  })

  test('$predicate strings ride into describe() even with no evaluator', () => {
    const gate = agentContract({
      'app.cart': {
        type: 'array',
        $predicate: '(cart) => cart.length >= 3',
      },
    })
    expect((gate.describe()['app.cart'] as any).$predicate).toBe(
      '(cart) => cart.length >= 3'
    )
  })
})

// --- 3. EXAMPLES LINT ---
describe('checkExamples — the spec proves itself at definition time', () => {
  test('a truthful schema yields no findings', () => {
    expect(checkExamples(orderSchema)).toEqual([])
  })

  test('an example its own schema refuses is reported with reasons', () => {
    const lying = { ...orderSchema, examples: [{ item: 'plum' }] }
    const findings = checkExamples(lying)
    expect(findings.length).toBe(1)
    expect(findings[0]).toMatchObject({
      schemaPath: 'root',
      kind: 'example',
      index: 0,
      problem: 'rejected',
    })
    expect(findings[0]!.reasons!.join('; ')).toContain('Missing qty')
  })

  test('a counterexample the schema accepts is reported', () => {
    const toothless = {
      type: 'object',
      properties: { qty: { type: 'number' } },
      $counterexamples: [{ qty: 1 }], // schema has no required — this passes
    }
    const findings = checkExamples(toothless)
    expect(findings).toEqual([
      {
        schemaPath: 'root',
        kind: 'counterexample',
        index: 0,
        problem: 'accepted',
      },
    ])
  })

  test('examples nested anywhere in the schema tree are exercised', () => {
    const nested = s.object({
      qty: s.number.meta({ examples: [3, 'not a number'] }),
    })
    const findings = checkExamples(nested)
    expect(findings.length).toBe(1)
    expect(findings[0]).toMatchObject({
      schemaPath: 'root.properties.qty',
      kind: 'example',
      index: 1,
      problem: 'rejected',
    })
  })

  test('lint runs strict: a lying example at an unsampled index is caught', () => {
    const items = unsampledBadArray()
    const schema = {
      type: 'array',
      items: { type: 'number' },
      examples: [items],
    }
    expect(checkExamples(schema).length).toBe(1)
  })

  test('counterexample under $predicate with no evaluator is unverifiable, not accepted', () => {
    const carted = {
      type: 'array',
      items: { type: 'number' },
      $predicate: '(cart) => cart.length >= 3',
      $counterexamples: [[1]], // structurally fine; only the predicate refuses it
    }
    expect(checkExamples(carted)).toEqual([
      {
        schemaPath: 'root',
        kind: 'counterexample',
        index: 0,
        problem: 'unverifiable',
      },
    ])
  })

  test('an example under an unevaluated $predicate is unverifiable, not silently passed', () => {
    const findings = checkExamples({
      type: 'number',
      $predicate: '(n) => n > 100',
      examples: [5],
    })
    expect(findings).toEqual([
      { schemaPath: 'root', kind: 'example', index: 0, problem: 'unverifiable' },
    ])
  })

  test('with an evaluator registered the predicate settles the verdict', () => {
    const carted = {
      type: 'array',
      items: { type: 'number' },
      $predicate: '(cart) => cart.length >= 3',
      $counterexamples: [[1], [1, 2, 3]],
    }
    const prev = setPredicateEvaluator(standInEvaluator)
    try {
      const findings = checkExamples(carted)
      // [1] is now genuinely refused; [1,2,3] passes and is a real finding
      expect(findings).toEqual([
        {
          schemaPath: 'root',
          kind: 'counterexample',
          index: 1,
          problem: 'accepted',
        },
      ])
    } finally {
      setPredicateEvaluator(prev)
    }
  })
})

describe('unenforcedKeywords — the honesty lint (#8)', () => {
  test('empty when the schema is fully within the enforced subset', () => {
    expect(unenforcedKeywords({ type: 'object', properties: { a: { type: 'number' } } })).toEqual([])
    // oneOf and exclusive bounds are enforced as of 1.8.0 → not listed
    expect(unenforcedKeywords({ oneOf: [{ type: 'string' }] })).toEqual([])
    expect(unenforcedKeywords({ type: 'number', exclusiveMinimum: 0 })).toEqual([])
  })

  test('lists unenforced keywords with their schema path, never throws', () => {
    expect(unenforcedKeywords({ type: 'object', allOf: [{ type: 'object' }] })).toEqual(['root.allOf'])
    expect(unenforcedKeywords({ not: { type: 'string' } })).toEqual(['root.not'])
    const nested = unenforcedKeywords({
      type: 'object',
      properties: { a: { $ref: '#/$defs/s' } },
      patternProperties: { '^x': { type: 'string' } },
    })
    expect(nested).toContain('root.patternProperties')
    expect(nested).toContain('root.properties.a.$ref')
    // it reports, it does not throw (unlike agentContract on the same schema)
    expect(() => unenforcedKeywords({ if: {}, then: {} })).not.toThrow()
    expect(unenforcedKeywords({ if: {}, then: {} }).sort()).toEqual(['root.if', 'root.then'])
  })

  test('a schema unenforcedKeywords flags is exactly one agentContract refuses', () => {
    const schema = { type: 'object', allOf: [{ type: 'object' }] }
    expect(unenforcedKeywords(schema).length).toBeGreaterThan(0)
    expect(() => agentContract({ 'app.x': schema })).toThrow()
  })

  // guards the enforcedChildren union walk (contract.ts): it recurses into
  // BOTH anyOf and oneOf branches. If that regressed to anyOf-only, an
  // unenforced keyword hidden inside a oneOf branch would go unreported and
  // the fail-closed gate would fail OPEN — with every other test still green.
  test('an unenforced keyword nested inside a oneOf/anyOf branch is still found (fail-closed honesty walk)', () => {
    expect(
      unenforcedKeywords({ oneOf: [{ allOf: [{ type: 'object' }] }] })
    ).toEqual(['root.oneOf.0.allOf'])
    expect(
      unenforcedKeywords({ anyOf: [{ type: 'string' }, { not: { const: 5 } }] })
    ).toEqual(['root.anyOf.1.not'])
    // and the gate refuses both, naming the branch path
    expect(() =>
      agentContract({ 'app.x': { oneOf: [{ allOf: [{ type: 'object' }] }] } })
    ).toThrow('root.oneOf.0.allOf')
    expect(() =>
      agentContract({ 'app.x': { anyOf: [{ type: 'string' }, { not: { const: 5 } }] } })
    ).toThrow('root.anyOf.1.not')
  })
})

// ---------------------------------------------------------------------------
// #10 — the uncontracted-path fail-open, reported by a consumer building a
// capability-gated write path. `check()` answered bare `true` both for a valid
// write and for "not my business", so the natural
// `if (verdict !== true) refuse()` did no validation at all over uncontracted
// roots; and the matcher that gets bracket paths right was private, so callers
// re-derived a version that silently misses them.
// ---------------------------------------------------------------------------
describe('agentContract — uncontracted paths (#10)', () => {
  const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false }

  test('affectedRoots exposes the real matcher, including bracket indexing', () => {
    const gate = agentContract({ billing_rules: schema })
    // at the root, under it (both spellings), and above it
    expect(gate.affectedRoots('billing_rules')).toEqual(['billing_rules'])
    expect(gate.affectedRoots('billing_rules.0.resource')).toEqual(['billing_rules'])
    // the case a hand-rolled `path.startsWith(root + '.')` misses — the whole
    // reason this is exported rather than left to callers
    expect(gate.affectedRoots('billing_rules[0].resource')).toEqual(['billing_rules'])
    // an ancestor write replaces the contracted subtree, so it is affected too
    expect(gate.affectedRoots('')).toEqual(['billing_rules'])
    // a non-root prefix is NOT a match
    expect(gate.affectedRoots('billing_rulesX')).toEqual([])
    expect(gate.affectedRoots('invoice_handling.filters.0.action')).toEqual([])
  })

  test('affectedRoots agrees with check() on every path form (they share one matcher)', () => {
    const gate = agentContract({ billing_rules: schema })
    for (const path of [
      'billing_rules',
      'billing_rules.0.resource',
      'billing_rules[0].resource',
      'billing_rulesX',
      'invoice_handling.filters.0.action',
    ]) {
      const contracted = gate.affectedRoots(path).length > 0
      // a contracted path with no proposal is a breach; an uncontracted one passes
      const verdict = gate.check(path, 'v')
      expect(verdict instanceof Error).toBe(contracted)
    }
  })

  test("unknownPath: 'refuse' makes the fail-closed posture expressible", () => {
    const open = agentContract({ billing_rules: schema })
    const closed = agentContract({ billing_rules: schema }, { unknownPath: 'refuse' })
    const stray = 'invoice_handling.filters.0.action'
    // default is unchanged — uncontracted writes pass
    expect(open.check(stray, 42)).toBe(true)
    // opt-in refuses, with a reason naming why
    const refused = closed.check(stray, 42)
    expect(refused).toBeInstanceOf(Error)
    expect((refused as Error).message).toContain('touches no contracted root')
    // and a CONTRACTED path still behaves exactly as before under the option
    expect(closed.check('billing_rules', { a: 'x' }, { root: 'billing_rules', proposed: { a: 'x' } })).toBe(true)
    expect(closed.check('billing_rules', { a: 1 }, { root: 'billing_rules', proposed: { a: 1 } })).toBeInstanceOf(Error)
  })
})

// ---------------------------------------------------------------------------
// v1.9.1 review remediation — three findings in the same family as #10 itself:
// a matcher that misses a legal spelling, an option that fails open on a typo,
// and a documented `true | Error` seam that actually threw.
// ---------------------------------------------------------------------------
describe('agentContract — 1.9.1 review remediation', () => {
  const S = { type: 'object', properties: { rate: { type: 'number' } }, required: ['rate'], additionalProperties: false }

  test("an unknownPath typo throws at construction rather than failing open", () => {
    expect(() => agentContract({ 'app.b': S }, { unknownPath: 'Refuse' as any })).toThrow('unknownPath')
    expect(() => agentContract({ 'app.b': S }, { unknownPath: '' as any })).toThrow('fail open')
    // the two legal values still construct
    expect(() => agentContract({ 'app.b': S }, { unknownPath: 'allow' })).not.toThrow()
    expect(() => agentContract({ 'app.b': S }, { unknownPath: 'refuse' })).not.toThrow()
  })

  test('a non-string path returns an Error, never throws (the true|Error seam)', () => {
    for (const gate of [
      agentContract({ 'app.b': S }),
      agentContract({ 'app.b': S }, { unknownPath: 'refuse' }),
    ]) {
      for (const bad of [undefined, null, 0, {}, ['app', 'b']]) {
        // NB: assert on the RETURN, not via .not.toThrow() — bun's matcher
        // treats a returned Error as a thrown one, so the wrapper would fail
        // on exactly the behavior we want. Reaching the next line at all is
        // the no-throw assertion; the Error is the seam's documented refusal.
        const verdict = gate.check(bad as any, 1)
        expect(verdict).toBeInstanceOf(Error)
      }
      // …but the query helper THROWS rather than answering "[]" — answering
      // "touches no contracted root" to an unevaluatable question would fail
      // open in the documented `affectedRoots(p).length === 0` posture
      expect(() => gate.affectedRoots(undefined as any)).toThrow(TypeError)
      expect(() => gate.affectedRoots(['a', 'b'] as any)).toThrow('must be a string')
    }
  })

  test("a gate with no schemas under unknownPath:'refuse' refuses the world", () => {
    const empty = agentContract({}, { unknownPath: 'refuse' })
    expect(empty.check('anything', 1)).toBeInstanceOf(Error)
    // and an uncontracted path carrying a proposal is still refused
    const gate = agentContract({ 'app.b': S }, { unknownPath: 'refuse' })
    expect(gate.check('other.root', 1, { root: 'other.root', proposed: 1 })).toBeInstanceOf(Error)
  })

  test('a stray `schema` key cannot turn a restrictive schema into an accept-all gate', () => {
    // toPlain's duck-typed unwrap ran before the allowlist, so this construed
    // as the boolean schema `true` — an accept-all gate wearing a closed
    // schema's clothes, reachable from wire data (`schema` is not a JSON
    // Schema keyword, so nothing else flagged it).
    expect(() =>
      agentContract({
        r: { type: 'object', properties: {}, additionalProperties: false, schema: true } as any,
      })
    ).toThrow('schema')
    // real builders still unwrap normally
    const built = agentContract({ r: s.object({ a: s.string }) })
    expect(built.describe().r).toEqual({
      type: 'object',
      properties: { a: { type: 'string' } },
      required: ['a'],
      additionalProperties: false,
    })
  })

  test('unknownPath: null does not slip past the guard into fail-open', () => {
    // `?? 'allow'` collapsed null into the permissive value, so a parsed-JSON
    // { "unknownPath": null } sailed through while 'Refuse' threw
    expect(() => agentContract({ 'a.b': S }, { unknownPath: null as any })).toThrow('unknownPath')
    // an explicitly absent option still defaults
    expect(() => agentContract({ 'a.b': S }, {})).not.toThrow()
    expect(agentContract({ 'a.b': S }, {}).check('somewhere.else', 1)).toBe(true)
  })

  test('fail-open corpus: no constructor option accepts a config value that opens the gate', () => {
    // The mechanical guard for the class that has produced a finding in four
    // consecutive releases: feed every option the values a parsed-JSON config
    // can actually produce, and assert each either THROWS or lands fail-CLOSED.
    // A new option that defaults permissive must be added here or this test is
    // the thing that notices.
    const fromConfig = [null, 0, 1, '', 'false', 'true', 'Refuse', 'REFUSE', NaN, [], {}]
    for (const v of fromConfig) {
      // strict: anything non-boolean must throw rather than silently sample
      expect(() => agentContract({ 'a.b': S }, { strict: v as any })).toThrow('strict')
      // unknownPath: anything not exactly 'allow'/'refuse' must throw
      expect(() => agentContract({ 'a.b': S }, { unknownPath: v as any })).toThrow('unknownPath')
    }
    // the legal values, and only those, construct
    expect(() => agentContract({ 'a.b': S }, { strict: true, unknownPath: 'allow' })).not.toThrow()
    expect(() => agentContract({ 'a.b': S }, { strict: false, unknownPath: 'refuse' })).not.toThrow()
    expect(() => agentContract({ 'a.b': S }, {})).not.toThrow()
    // and the default posture is still the strict one
    const big = unsampledBadArray()
    const g = agentContract({ 'a.nums': { type: 'array', items: { type: 'number' } } })
    expect(g.check('a.nums', big, { root: 'a.nums', proposed: big })).toBeInstanceOf(Error)
  })

})

describe('agentContract — the path tokenizer (v1.14.0, #1349)', () => {
  const S = { type: 'number' }
  const multi = agentContract({ 'app.billing': S })

  test('every spelling of a location is the same location', () => {
    // 1.13.0 matched by string prefix, so respelling a ROOT segment escaped
    // the gate (these all answered [] and check() returned true)
    for (const path of [
      'app.billing', 'app.billing.rate', 'app.billing[0].rate', 'app.billing["rate"]',
      'app["billing"].rate', "app['billing'].rate", '["app"].billing.rate', '["app"]["billing"]',
    ]) {
      expect(multi.affectedRoots(path)).toEqual(['app.billing'])
      expect(multi.check(path, 1)).toBeInstanceOf(Error) // no proposal → breach
    }
    // an ancestor write replaces the subtree
    expect(multi.affectedRoots('app')).toEqual(['app.billing'])
    expect(multi.affectedRoots('')).toEqual(['app.billing'])
    // a quoted key is ONE segment: `app["billing.rate"]` is not app.billing.rate
    expect(multi.affectedRoots('app["billing.rate"]')).toEqual([])
    // non-root prefixes and siblings are still not matches
    // a JSON Pointer is one key with slashes in it — and an applier writes it
    // there, at the top level, not under app.billing
    for (const path of ['app.billingX', 'app.other', 'apps.billing', 'billing', '/app/billing/rate']) {
      expect(multi.affectedRoots(path)).toEqual([])
    }
    // index and dotted digits reach the same element; leading zeros do not
    const g = agentContract({ 'a.b': S })
    expect(g.affectedRoots('a.b[0]')).toEqual(['a.b'])
    expect(g.affectedRoots('a[0]')).toEqual([]) // the key '0', not 'b'
    expect(g.affectedRoots('a["b"][00]')).toEqual(['a.b'])
  })

  test("a selector could resolve to any key, so it touches every root it might reach", () => {
    // tosijs's applier reads `[=billing]` as "the key billing" — so in
    // 1.13.0 `app[=billing].rate` WROTE app.billing.rate while the gate
    // called it uncontracted
    expect(multi.affectedRoots('app[=billing].rate')).toEqual(['app.billing'])
    expect(multi.check('app[=billing].rate', 1)).toBeInstanceOf(Error)
    const two = agentContract({ 'a.x': S, 'b.x': S })
    expect(two.affectedRoots('[id=1].x')).toEqual(['a.x', 'b.x'])
    // a quoted body with '=' is a selector, as the applier reads it
    expect(multi.affectedRoots('app["id=1"]')).toEqual(['app.billing'])
    // a selector past the root is ordinary subtree addressing
    const list = agentContract({ 'app.movies': { type: 'array' } })
    expect(list.affectedRoots('app.movies[id=666].title')).toEqual(['app.movies'])
  })

  test('a malformed path fails closed, whatever unknownPath says', () => {
    const malformed = [
      'a..b', '.a', 'a.', 'a[', 'a]', 'a[0', 'a[]', 'a[x]', 'a[-1]', 'a[1abc]', 'a[0]b',
      'a.[0]', 'a["unterminated]', "a['x]", "a['it's']",
      // appliers disagree on escapes: lodash strips the backslash, so
      // `app["\\billing"]` WRITES app.billing while JSON reads "\x08illing"
      'app["\\billing"].rate', 'app["\\tax"]', 'app["\\u0062illing"]', 'a["\\""]',
    ]
    for (const posture of ['allow', 'refuse'] as const) {
      const gate = agentContract({ 'app.billing': S }, { unknownPath: posture })
      for (const path of malformed) {
        const verdict = gate.check(path, 1)
        expect(verdict).toBeInstanceOf(Error)
        expect((verdict as Error).message).toContain('cannot place')
        expect(() => gate.affectedRoots(path)).toThrow(SyntaxError)
      }
    }
  })

  test('roots outside the grammar are refused at construction', () => {
    for (const root of [
      '', 'app.', '.app', 'a..b', ' app', 'app ', '/app/order', 'app\\.x',
      'list[0]', 'list.0', 'list[id=666]', 'app["x"]', '0', 'a.b c',
      // tosijs's applier writes the key 'NaN' for any non-numeric bracket on
      // an array (`list["foo"]` → list.NaN), so no matcher can place it
      'list.NaN', 'NaN',
    ]) {
      expect(() => agentContract({ [root]: S })).toThrow(/not a dotted name/)
    }
    expect(() => agentContract({ 'list[0]': S })).toThrow('contract the containing array')
    expect(() => agentContract({ ' app': S })).not.toThrow('containing array')
    for (const root of ['app', 'app.billing_rules', 'my-app.$cache', '_x.y2']) {
      expect(() => agentContract({ [root]: S })).not.toThrow()
    }
    // nesting is judged on segments, not string prefixes
    expect(() => agentContract({ app: S, 'app.x': S })).toThrow('nested')
    expect(() => agentContract({ app: S, app2: S, 'apps.x': S })).not.toThrow()
  })

  test('path parsing is linear — no blowup on hostile paths', () => {
    // v1.10.0's reverted regex was O(n^2) on unbalanced brackets: ~977ms at
    // 40k chars, ~24s at 200k, on the agent-supplied field of a capability gate
    const gate = agentContract({ 'app.billing': S, 'app.other': S })
    const N = 200_000
    const hostile = [
      '['.repeat(N), ']'.repeat(N), '.'.repeat(N), 'a'.repeat(N),
      'a.'.repeat(N / 2) + 'a', '[0]'.repeat(N / 3), '[=x]'.repeat(N / 4),
      'app[' + '"'.repeat(N), 'app["' + '\\'.repeat(N) + '"]',
    ]
    const t = performance.now()
    for (const path of hostile) {
      gate.check(path, 1)
      try { gate.affectedRoots(path) } catch {}
    }
    expect(performance.now() - t).toBeLessThan(250)
  })
})


describe('checkExamples traversal + predicate reachability (v1.13.0)', () => {
  // these assert the NO-evaluator verdicts; restore whatever was registered
  let prev: any
  beforeEach(() => { prev = setPredicateEvaluator(null as any) })
  afterEach(() => { setPredicateEvaluator(prev) })
  const lie = { type: 'number', examples: ['not a number'] }
  test('a lying example is found in every branch of the lint walk, with its path', () => {
    const schema: any = {
      type: 'object',
      properties: { p: lie },
      additionalProperties: lie,
      anyOf: [lie],
      oneOf: [lie],
      allOf: [lie],
      not: lie,
      prefixItems: [lie],
      $defs: { d: lie },
    }
    const tuple: any = { type: 'array', items: [lie, lie], minItems: 2, maxItems: 2 }
    const list: any = { type: 'array', items: lie }
    const paths = [...checkExamples(schema), ...checkExamples(tuple), ...checkExamples(list)]
      .filter((f) => f.problem === 'rejected')
      .map((f) => f.schemaPath)
      .sort()
    expect(paths).toEqual([
      'root.$defs.d', 'root.additionalProperties', 'root.allOf.0', 'root.anyOf.0',
      'root.items', 'root.items.0', 'root.items.1', 'root.not', 'root.oneOf.0',
      'root.prefixItems.0', 'root.properties.p',
    ].sort())
  })

  test('a predicate on a DESCENDANT makes the parent\'s verdict unverifiable (no evaluator)', () => {
    const schema: any = {
      type: 'object',
      properties: { n: { type: 'number', $predicate: 'x => x > 0' } },
      $counterexamples: [{ n: -1 }],
    }
    const [f] = checkExamples(schema)
    expect(f).toMatchObject({ schemaPath: 'root', kind: 'counterexample', problem: 'unverifiable' })
  })

  test('a predicate validate never RUNS (in not / allOf / $defs) cannot make a verdict unverifiable', () => {
    for (const where of [
      { not: { $predicate: 'x => false' } },
      { allOf: [{ $predicate: 'x => false' }] },
      { $defs: { unused: { $predicate: 'x => false' } } },
    ]) {
      const schema: any = { type: 'number', ...where, $counterexamples: [5] }
      // 5 is accepted whatever any evaluator says: the predicate is unreachable
      expect(checkExamples(schema)).toEqual([
        { schemaPath: 'root', kind: 'counterexample', index: 0, problem: 'accepted' },
      ])
    }
  })
})

describe('a gate refuses a keyword whose value switches it off', () => {
  // per enforced keyword: values that would refuse nothing, or why none exists
  const none = (why: string) => why
  const off: Record<string, unknown[] | string> = {
    type: [[]],
    $predicate: ['', '  '],
    multipleOf: [0, -0, 1e-11, 2e-10, -2, NaN, Infinity],
    minimum: [NaN, -Infinity],
    maximum: [NaN, Infinity],
    exclusiveMinimum: [NaN, -Infinity],
    exclusiveMaximum: [NaN, Infinity],
    minLength: [NaN],
    maxLength: [NaN, Infinity],
    minItems: [NaN],
    maxItems: [NaN, Infinity],
    minProperties: [NaN],
    maxProperties: [NaN, Infinity],
    format: ['', 'hostname', '__proto__', 'hasOwnProperty'],
    items: [null],
    additionalProperties: [null],
    const: none('every defined value pins'),
    enum: none('an empty enum refuses everything'),
    anyOf: none('an empty anyOf refuses everything'),
    oneOf: none('an empty oneOf refuses everything'),
    required: none('an empty list plainly requires nothing'),
    properties: none('an empty map plainly declares nothing'),
    pattern: none('an empty pattern matches everything by its own grammar'),
    'x-tjs-undefined': none('a marker beside type: null, not a constraint'),
  }
  const typeFor = (key: string) => CONSTRAINT_DOMAINS.find(([k]) => k === key)?.[1][0] ?? 'number'

  test('every enforced keyword is accounted for', () => {
    expect(Object.keys(off).sort()).toEqual([...ENFORCED_KEYWORDS].sort())
  })

  test('agentContract, contractValidator and unenforcedKeywords all refuse them', () => {
    for (const [key, values] of Object.entries(off)) {
      // present but undefined: validate reads it as absent
      for (const value of [undefined, ...(Array.isArray(values) ? values : [])]) {
        const schema: any = { type: typeFor(key), ...(key === 'items' ? { maxItems: 1 } : {}), [key]: value }
        const where = `root.${key}`
        expect([key, value, unenforcedKeywords(schema).some((f) => f.startsWith(where))]).toEqual([key, value, true])
        expect(() => agentContract({ app: schema })).toThrow(where)
        expect((contractValidator(1, schema) as Error).message).toContain(where)
      }
    }
  })

  test('ordinary values still construct', () => {
    for (const schema of [
      { type: 'number', multipleOf: 0.01 },
      { type: 'number', minimum: 0, maximum: 0 },
      { type: ['string'], minLength: 0 },
      s.object({ a: s.number.step(0.5).min(-1), b: s.enum(['x']).optional }),
    ]) expect(unenforcedKeywords(schema)).toEqual([])
  })
})

describe('contractValidator — the per-value twin (board #4318)', () => {
  test('a typeless enum is judged on its own, at the root and below it', () => {
    const mode = { enum: ['a', 'b'] }
    const holder = { type: 'object', properties: { mode }, required: ['mode'] }
    for (const ok of ['a', 'b']) {
      expect(contractValidator(ok, mode)).toBe(true)
      expect(contractValidator({ mode: ok }, holder)).toBe(true)
    }
    for (const bad of ['c', null, undefined, 1]) {
      expect((contractValidator(bad, mode) as Error).message).toBe('root: Enum mismatch')
      expect((contractValidator({ mode: bad }, holder) as Error).message).toBe('mode: Enum mismatch')
      expect(validate(bad, mode)).toBe(false)
    }
    expect(contractValidator(undefined, { enum: ['a', undefined] })).toBe(true)
  })

  const message = (value: unknown, schema: any) => {
    const verdict = contractValidator(value, schema)
    return verdict instanceof Error ? verdict.message : verdict
  }

  test('true, or an Error carrying the path and the reason', () => {
    expect(contractValidator(1, { type: 'number' })).toBe(true)
    expect(message('x', { type: 'number' })).toBe('root: Expected number')
    expect(message({ qty: 'x' }, s.object({ qty: s.number }))).toBe('qty: Expected number')
  })

  test('it scans in full', () => {
    const list = { type: 'array', items: { type: 'number' } }
    const bad = unsampledBadArray()
    expect(validate(bad, list as any, { strict: false })).toBe(true) // what a sample misses
    expect(message(bad, list)).toBe('3: Expected number')
  })

  test('it refuses what agentContract refuses at construction, for every value', () => {
    const refused: [string, any, string][] = [
      ['an unenforced keyword', { type: 'number', allOf: [{ minimum: 5 }] }, 'root.allOf'],
      ['a nested one', { type: 'object', properties: { a: { $ref: '#/x' } } }, 'root.properties.a.$ref'],
      ['a typo', { type: 'number', minumum: 5 }, 'root.minumum'],
      ['a stray schema key', { type: 'number', schema: true }, 'root.schema'],
      ['an unenforced format', { type: 'string', format: 'hostname' }, "root.format:'hostname'"],
      ['not a schema', null, 'root (not a schema)'],
    ]
    for (const [what, schema, where] of refused) {
      expect([what, message(1, schema)]).toEqual([what, expect.stringContaining(where)])
      expect(() => agentContract({ app: schema })).toThrow(where)
    }
    expect(contractValidator(1, true)).toBe(true) // boolean schemas are enforced
    expect(message(1, false)).toBe('root: Schema forbids value')
  })

  test('a $predicate needs an evaluator, and one that did not judge is a refusal', () => {
    const schema = { type: 'number', $predicate: '(n) => n > 0' }
    const prev = setPredicateEvaluator(null)
    try {
      expect(message(1, schema)).toBe('schema carries a $predicate but no evaluator is registered')
      setPredicateEvaluator(standInEvaluator)
      expect(contractValidator(1, schema)).toBe(true)
      expect(message(-1, schema)).toBe('root: Predicate mismatch')
      setPredicateEvaluator((_source, _value, scope) => {
        scope!.refused = 'out of fuel'
        return true
      })
      expect(message(1, schema)).toBe('root: Not judged by its $predicate: out of fuel')
    } finally {
      setPredicateEvaluator(prev)
    }
  })

  test('it never throws', () => {
    const cyclic: any = { type: 'array' }
    cyclic.items = cyclic
    expect(contractValidator([], cyclic)).toBeInstanceOf(Error)
    const hostile = { get type() { throw new Error('boom') } }
    expect(message(1, hostile)).toContain('internal validation error: boom')
    expect(message(1, { get validate() { throw new Error('boom') } })).toBe('internal validation error: boom')
    const prev = setPredicateEvaluator(() => { throw new Error('exploded') })
    try {
      expect(message(1, { type: 'number', $predicate: 'x' })).toBe('internal validation error: exploded')
      // anything can be thrown, and none of it may escape a gate
      const thrown = [null, undefined, Symbol('s'), 'text', { message: Symbol('m') }, { get message() { throw null } }]
      const schema: any = { type: 'number', $predicate: 'x', examples: [1], $counterexamples: [2] }
      for (const value of thrown) {
        setPredicateEvaluator(() => { throw value })
        expect(message(1, schema)).toContain('internal validation error')
        expect(agentContract({ app: schema }).check('app', 1, { root: 'app', proposed: 1 })).toBeInstanceOf(Error)
        expect(checkExamples(schema)).toHaveLength(1)
        expect(filter(1, schema)).toBeInstanceOf(Error)
      }
    } finally {
      setPredicateEvaluator(prev)
    }
  })
})
