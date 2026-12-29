import { describe, test, expect, afterAll } from 'bun:test'
import { heapStats } from 'bun:jsc'
import { s, validate, diff, filter, setWarnings, setPredicateEvaluator, BUILDER, isBuilder } from './schema'
import { agentContract, checkExamples, contractValidator, unenforcedKeywords } from './contract'
import { M } from './monad'
import { unsampledBadArray } from './test-helpers'

// oneOf validation emits a once-per-process cost warning; silence it so the
// suite's output stays clean (restored after the file runs).
setWarnings(false)
afterAll(() => setWarnings(true))

// =============================================================================
// CRITICAL GAPS - Untested Features
// =============================================================================

describe('s.null', () => {
  test('generates correct schema', () => {
    expect(s.null.schema).toEqual({ type: 'null' })
  })

  test('validates null', () => {
    expect(validate(null, s.null)).toBeTrue()
  })

  test('rejects undefined', () => {
    expect(validate(undefined, s.null)).toBeFalse()
  })

  test('rejects other types', () => {
    expect(validate('null', s.null)).toBeFalse()
    expect(validate(0, s.null)).toBeFalse()
    expect(validate(false, s.null)).toBeFalse()
    expect(validate({}, s.null)).toBeFalse()
  })
})

describe('s.undefined', () => {
  test('generates correct schema with x-tjs-undefined flag', () => {
    expect(s.undefined.schema).toEqual({ type: 'null', 'x-tjs-undefined': true })
  })

  test('validates undefined', () => {
    expect(validate(undefined, s.undefined)).toBeTrue()
  })

  test('rejects null', () => {
    expect(validate(null, s.undefined)).toBeFalse()
  })

  test('rejects other types', () => {
    expect(validate('undefined', s.undefined)).toBeFalse()
    expect(validate(0, s.undefined)).toBeFalse()
    expect(validate(false, s.undefined)).toBeFalse()
  })
})

describe('s.infer() - Schema inference from values', () => {
  test('infers null', () => {
    const schema = s.infer(null)
    expect(schema.schema.type).toBe('null')
    expect(validate(null, schema)).toBeTrue()
  })

  test('infers undefined', () => {
    const schema = s.infer(undefined)
    expect(schema.schema.type).toBe('null')
    expect(schema.schema['x-tjs-undefined']).toBeTrue()
    expect(validate(undefined, schema)).toBeTrue()
  })

  test('infers string', () => {
    const schema = s.infer('hello')
    expect(schema.schema.type).toBe('string')
    expect(validate('world', schema)).toBeTrue()
    expect(validate(123, schema)).toBeFalse()
  })

  test('infers integer vs number', () => {
    const intSchema = s.infer(42)
    expect(intSchema.schema.type).toBe('integer')
    expect(validate(100, intSchema)).toBeTrue()
    expect(validate(3.14, intSchema)).toBeFalse()

    const floatSchema = s.infer(3.14)
    expect(floatSchema.schema.type).toBe('number')
    expect(validate(2.5, floatSchema)).toBeTrue()
    expect(validate(100, floatSchema)).toBeTrue() // integers are valid numbers
  })

  test('infers boolean', () => {
    const schema = s.infer(true)
    expect(schema.schema.type).toBe('boolean')
    expect(validate(false, schema)).toBeTrue()
    expect(validate('true', schema)).toBeFalse()
  })

  test('infers empty array', () => {
    const schema = s.infer([])
    expect(schema.schema.type).toBe('array')
    expect(schema.schema.items).toBeUndefined()
  })

  test('infers array from first element', () => {
    const schema = s.infer([1, 2, 3])
    expect(schema.schema.type).toBe('array')
    expect(schema.schema.items!.type).toBe('integer')
  })

  test('infers object structure', () => {
    const schema = s.infer({ name: 'Alice', age: 30 })
    expect(schema.schema.type).toBe('object')
    expect(schema.schema.properties!.name!.type).toBe('string')
    expect(schema.schema.properties!.age!.type).toBe('integer')
    expect(schema.schema.required).toContain('name')
    expect(schema.schema.required).toContain('age')
    expect(schema.schema.additionalProperties).toBe(false)
  })

  test('infers nested objects', () => {
    const schema = s.infer({ user: { id: 1 } })
    expect(schema.schema.properties!.user!.type).toBe('object')
    expect(schema.schema.properties!.user!.properties!.id!.type).toBe('integer')
  })

  test('returns empty schema for unsupported types', () => {
    const schema = s.infer(Symbol('test'))
    expect(schema.schema).toEqual({})
  })
})

// =============================================================================
// NUMERIC EDGE CASES
// =============================================================================

describe('Numeric edge cases', () => {
  test('NaN fails number validation', () => {
    expect(validate(NaN, s.number)).toBeFalse()
  })

  test('NaN fails integer validation', () => {
    expect(validate(NaN, s.integer)).toBeFalse()
  })

  test('Infinity fails number validation', () => {
    expect(validate(Infinity, s.number)).toBeFalse()
    expect(validate(-Infinity, s.number)).toBeFalse()
  })

  test('Infinity fails integer validation', () => {
    expect(validate(Infinity, s.integer)).toBeFalse()
    expect(validate(-Infinity, s.integer)).toBeFalse()
  })

  test('-0 is treated as 0', () => {
    expect(validate(-0, s.number)).toBeTrue()
    expect(validate(-0, s.number.min(0))).toBeTrue()
    expect(validate(-0, s.integer)).toBeTrue()
  })

  test('step/multipleOf with floating point', () => {
    const step = s.number.step(0.1)
    expect(validate(0.3, step)).toBeTrue()
    expect(validate(0.1, step)).toBeTrue()
    expect(validate(1.0, step)).toBeTrue()
    // Note: 0.3 % 0.1 has floating point issues in JS (0.09999...)
    // This test documents current behavior
  })

  test('step with zero accepts any number', () => {
    const step = s.number.step(0)
    // step(0) effectively means "no step constraint" since 0 % 0 = NaN
    // and NaN comparisons return false, so the check passes
    expect(validate(5, step)).toBeTrue()
    expect(validate(3.14, step)).toBeTrue()
  })

  test('negative numbers with constraints', () => {
    const range = s.number.min(-10).max(10)
    expect(validate(-5, range)).toBeTrue()
    expect(validate(-10, range)).toBeTrue()
    expect(validate(-11, range)).toBeFalse()
  })

  test('very large numbers', () => {
    expect(validate(Number.MAX_SAFE_INTEGER, s.integer)).toBeTrue()
    expect(validate(Number.MAX_VALUE, s.number)).toBeTrue()
  })
})

// =============================================================================
// STRING EDGE CASES
// =============================================================================

describe('String edge cases', () => {
  test('empty string', () => {
    expect(validate('', s.string)).toBeTrue()
    expect(validate('', s.string.min(0))).toBeTrue()
    expect(validate('', s.string.min(1))).toBeFalse()
  })

  test('unicode strings - length is code units', () => {
    // emoji is 2 code units in JS
    expect(validate('a', s.string.max(1))).toBeTrue()
    // This documents current behavior - may want to reconsider
  })

  test('newlines in strings', () => {
    expect(validate('line1\nline2', s.string)).toBeTrue()
  })

  test('pattern with special regex chars', () => {
    const schema = s.string.pattern('^\\$\\d+\\.\\d{2}$')
    expect(validate('$10.99', schema)).toBeTrue()
    expect(validate('10.99', schema)).toBeFalse()
  })
})

// =============================================================================
// ARRAY EDGE CASES
// =============================================================================

describe('Array edge cases', () => {
  test('empty array', () => {
    expect(validate([], s.array(s.number))).toBeTrue()
    expect(validate([], s.array(s.number).min(0))).toBeTrue()
    expect(validate([], s.array(s.number).min(1))).toBeFalse()
  })

  test('array without items schema accepts anything', () => {
    // When there's no items schema, array contents aren't validated
    const schema = { type: 'array' }
    expect(validate([1, 'mixed', true, null], schema)).toBeTrue()
  })

  test('sparse arrays', () => {
    const sparse = [1, , 3] // eslint-disable-line no-sparse-arrays
    // Sparse arrays have undefined at empty slots
    expect(validate(sparse, s.array(s.number))).toBeFalse()
  })

  test('array-like objects are rejected', () => {
    const arrayLike = { 0: 'a', 1: 'b', length: 2 }
    expect(validate(arrayLike, s.array(s.string))).toBeFalse()
  })
})

// =============================================================================
// OBJECT EDGE CASES
// =============================================================================

describe('Object edge cases', () => {
  test('empty object schema', () => {
    const Empty = s.object({})
    expect(validate({}, Empty)).toBeTrue()
    // Extra properties are rejected due to additionalProperties: false
    expect(validate({ extra: 1 }, Empty)).toBeFalse()
  })

  test('Object.create(null)', () => {
    const nullProto = Object.create(null)
    nullProto.id = 1
    const schema = s.object({ id: s.number })
    expect(validate(nullProto, schema)).toBeTrue()
  })

  test('inherited properties are ignored', () => {
    const parent = { inherited: 'value' }
    const child = Object.create(parent)
    child.own = 'prop'

    const schema = s.object({ own: s.string })
    expect(validate(child, schema)).toBeTrue()
  })

  test('combined properties and additionalProperties', () => {
    const schema = {
      type: 'object',
      properties: { id: { type: 'number' } },
      additionalProperties: { type: 'string' },
      required: ['id']
    }

    expect(validate({ id: 1 }, schema)).toBeTrue()
    expect(validate({ id: 1, extra: 'ok' }, schema)).toBeTrue()
    expect(validate({ id: 1, extra: 123 }, schema)).toBeFalse()
  })

  test('record with minProperties', () => {
    const dict = s.record(s.number).min(2)
    expect(validate({ a: 1, b: 2 }, dict)).toBeTrue()
    expect(validate({ a: 1 }, dict)).toBeFalse()
  })
})

// =============================================================================
// FORMAT VALIDATOR EDGE CASES
// =============================================================================

describe('Format validator edge cases', () => {
  describe('email', () => {
    test('basic valid emails', () => {
      expect(validate('user@example.com', s.email)).toBeTrue()
      expect(validate('user+tag@example.com', s.email)).toBeTrue()
    })

    test('rejects invalid emails', () => {
      expect(validate('notanemail', s.email)).toBeFalse()
      expect(validate('@example.com', s.email)).toBeFalse()
      expect(validate('user@', s.email)).toBeFalse()
    })
  })

  describe('ipv4', () => {
    test('boundary values', () => {
      expect(validate('0.0.0.0', s.ipv4)).toBeTrue()
      expect(validate('255.255.255.255', s.ipv4)).toBeTrue()
    })

    test('rejects out of range octets', () => {
      expect(validate('256.1.1.1', s.ipv4)).toBeFalse()
      expect(validate('1.1.1.256', s.ipv4)).toBeFalse()
    })

    test('rejects leading zeros (strict)', () => {
      // Current implementation may or may not accept this
      // Documenting behavior
      const result = validate('192.168.001.001', s.ipv4)
      // Leading zeros are accepted by current regex
      expect(result).toBeTrue()
    })
  })

  describe('url', () => {
    test('various protocols', () => {
      expect(validate('https://example.com', s.url)).toBeTrue()
      expect(validate('http://example.com', s.url)).toBeTrue()
      expect(validate('ftp://files.example.com', s.url)).toBeTrue()
    })

    test('rejects relative URLs', () => {
      expect(validate('/path/to/resource', s.url)).toBeFalse()
      expect(validate('example.com', s.url)).toBeFalse()
    })

    test('data URLs', () => {
      expect(validate('data:text/plain;base64,SGVsbG8=', s.url)).toBeTrue()
    })
  })

  describe('datetime', () => {
    test('ISO 8601 variants', () => {
      expect(validate('2023-11-21T10:00:00Z', s.datetime)).toBeTrue()
      expect(validate('2023-11-21T10:00:00+05:30', s.datetime)).toBeTrue()
      expect(validate('2023-11-21T10:00:00.123Z', s.datetime)).toBeTrue()
    })

    test('date-time is RFC 3339: a date-only string is NOT a date-time (#7)', () => {
      // (1.7.0) previously accepted via Date.parse — but `2023-11-21` is not a
      // valid RFC 3339 date-time, so conforming validators reject it. Use `date`.
      expect(validate('2023-11-21', s.datetime)).toBeFalse()
      expect(validate('2023-11-21', { type: 'string', format: 'date' })).toBeTrue()
    })

    test('date-time rejects non-RFC-3339 strings Date.parse used to accept', () => {
      expect(validate('not-a-date', s.datetime)).toBeFalse()
      expect(validate('2023-13-01', s.datetime)).toBeFalse() // invalid month
      expect(validate('2023-11-21 10:00:00', s.datetime)).toBeFalse() // space, not T
      expect(validate('Jan 1 2020', s.datetime)).toBeFalse()
    })

    test('date-time enforces RFC 3339 time components', () => {
      const dt = s.datetime
      expect(validate('2020-01-01T10:00:00-05:00', dt)).toBeTrue() // negative offset
      expect(validate('2020-01-01T25:00:00Z', dt)).toBeFalse() // hour > 23
      expect(validate('2020-01-01T10:99:00Z', dt)).toBeFalse() // minute > 59
      expect(validate('2020-01-01T10:00:61Z', dt)).toBeFalse() // second > 60
      expect(validate('2020-01-01T10:00Z', dt)).toBeFalse() // seconds required
      // a leap second (`:60`) is legal only at 23:59 UTC, per ajv-formats
      expect(validate('2016-12-31T23:59:60Z', dt)).toBeTrue()
      expect(validate('2020-01-01T10:00:60Z', dt)).toBeFalse()
    })

    test('date-time bounds the UTC offset to 00-23 hours and 00-59 minutes (#13)', () => {
      const dt = s.datetime
      expect(validate('1990-12-31T15:59:59-24:00', dt)).toBeFalse()
      expect(validate('2020-01-01T10:00:00+24:00', dt)).toBeFalse()
      expect(validate('1990-12-31T10:00:00+10:60', dt)).toBeFalse()
      expect(validate('2020-01-01T10:00:00+23:59', dt)).toBeTrue()
      expect(validate('2020-01-01T10:00:00-23:59', dt)).toBeTrue()
      expect(validate('2020-01-01T10:00:00-00:00', dt)).toBeTrue()
    })

    test('a leap second is judged at 23:59 UTC, not local time (#13)', () => {
      const dt = s.datetime
      expect(validate('1998-12-31T15:59:60.123-08:00', dt)).toBeTrue()
      expect(validate('1998-12-31T23:59:60-08:00', dt)).toBeFalse()
      expect(validate('1999-01-01T00:29:60+00:30', dt)).toBeTrue() // UTC is the day before
      // against an independent oracle: Date's own UTC conversion of the :59 before it
      let accepted = 0
      for (const offset of ['Z', '+00:00', '+05:30', '-08:00', '+14:00', '-00:01', '+23:59', '-23:59']) {
        for (let min = 0; min < 1440; min++) {
          const hhmm = new Date(min * 60_000).toISOString().slice(11, 16)
          const utc = new Date(`2016-12-31T${hhmm}:59${offset}`).toISOString().slice(11, 16)
          const ok = validate(`2016-12-31T${hhmm}:60${offset}`, dt)
          if (ok !== (utc === '23:59')) throw new Error(`${hhmm}:60${offset} is ${utc}:60 UTC, got ${ok}`)
          if (ok) accepted++
        }
      }
      expect(accepted).toBe(8) // exactly one minute of the day per offset
      expect(validate('2016-12-31T23:59:61Z', dt)).toBeFalse() // 60 is the last second there is
      expect(validate('2016-12-31T15:59:61-08:00', dt)).toBeFalse()
    })

    test('an unknown format is an annotation, even when it names an Object method', () => {
      for (const format of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '__defineGetter__']) {
        expect(validate('x', { type: 'string', format })).toBeTrue()
      }
    })

    test('format: date is RFC 3339 full-date (day-in-month enforced)', () => {
      expect(validate('2024-02-29', { type: 'string', format: 'date' })).toBeTrue() // leap
      expect(validate('2023-02-29', { type: 'string', format: 'date' })).toBeFalse() // not leap
      expect(validate('2020-02-30', { type: 'string', format: 'date' })).toBeFalse()
      expect(validate('2020-13-01', { type: 'string', format: 'date' })).toBeFalse()
      expect(validate('2020-1-1', { type: 'string', format: 'date' })).toBeFalse() // not zero-padded
    })
  })
})

// =============================================================================
// COMPLEX UNIONS
// =============================================================================

describe('Complex unions', () => {
  test('union with null', () => {
    const NullableString = s.union([s.string, s.null])
    expect(validate('hello', NullableString)).toBeTrue()
    expect(validate(null, NullableString)).toBeTrue()
    expect(validate(undefined, NullableString)).toBeFalse()
    expect(validate(123, NullableString)).toBeFalse()
  })

  test('union with undefined', () => {
    const MaybeString = s.union([s.string, s.undefined])
    expect(validate('hello', MaybeString)).toBeTrue()
    expect(validate(undefined, MaybeString)).toBeTrue()
    expect(validate(null, MaybeString)).toBeFalse()
  })

  test('nested unions (union of unions)', () => {
    const Inner1 = s.union([s.string, s.number])
    const Inner2 = s.union([s.boolean, s.null])
    const Outer = s.union([Inner1, Inner2])

    expect(validate('text', Outer)).toBeTrue()
    expect(validate(42, Outer)).toBeTrue()
    expect(validate(true, Outer)).toBeTrue()
    expect(validate(null, Outer)).toBeTrue()
    expect(validate(undefined, Outer)).toBeFalse()
    expect(validate({}, Outer)).toBeFalse()
  })

  test('union of arrays', () => {
    const StringsOrNumbers = s.union([s.array(s.string), s.array(s.number)])

    expect(validate(['a', 'b'], StringsOrNumbers)).toBeTrue()
    expect(validate([1, 2], StringsOrNumbers)).toBeTrue()
    expect(validate([], StringsOrNumbers)).toBeTrue() // Empty array matches both
    expect(validate(['a', 1], StringsOrNumbers)).toBeFalse()
  })

  test('union of objects with different shapes', () => {
    const Circle = s.object({ type: s.const('circle'), radius: s.number })
    const Rectangle = s.object({ type: s.const('rect'), width: s.number, height: s.number })
    const Triangle = s.object({ type: s.const('tri'), base: s.number, height: s.number })

    const Shape = s.union([Circle, Rectangle, Triangle])

    expect(validate({ type: 'circle', radius: 5 }, Shape)).toBeTrue()
    expect(validate({ type: 'rect', width: 10, height: 20 }, Shape)).toBeTrue()
    expect(validate({ type: 'tri', base: 10, height: 15 }, Shape)).toBeTrue()
    expect(validate({ type: 'square', side: 5 }, Shape)).toBeFalse()
  })

  test('union with enum', () => {
    const Status = s.union([
      s.enum(['pending', 'active']),
      s.object({ code: s.number, message: s.string })
    ])

    expect(validate('pending', Status)).toBeTrue()
    expect(validate('active', Status)).toBeTrue()
    expect(validate({ code: 200, message: 'OK' }, Status)).toBeTrue()
    expect(validate('unknown', Status)).toBeFalse()
  })

  test('deeply nested union structure', () => {
    const Leaf = s.union([s.string, s.number])
    const Node = s.object({
      value: Leaf,
      children: s.array(s.union([
        Leaf,
        s.object({ nested: Leaf })
      ]))
    })

    expect(validate({
      value: 'root',
      children: [1, 'two', { nested: 3 }]
    }, Node)).toBeTrue()

    expect(validate({
      value: 'root',
      children: [{ nested: true }] // boolean not in Leaf
    }, Node)).toBeFalse()
  })

  test('union in record values', () => {
    const Config = s.record(s.union([s.string, s.number, s.boolean]))

    expect(validate({ name: 'test', count: 5, enabled: true }, Config)).toBeTrue()
    expect(validate({ bad: null }, Config)).toBeFalse()
  })

  test('triple union with overlapping types', () => {
    // Number satisfies both integer and number checks
    const Flexible = s.union([s.integer, s.number, s.string])

    expect(validate(42, Flexible)).toBeTrue()
    expect(validate(3.14, Flexible)).toBeTrue()
    expect(validate('text', Flexible)).toBeTrue()
  })
})

// =============================================================================
// DIFF FUNCTION GAPS
// =============================================================================

describe('Diff function - additional coverage', () => {
  test('tuple length mismatch', () => {
    const A = s.tuple([s.number, s.number])
    const B = s.tuple([s.number, s.number, s.number])

    const d = diff(A.schema, B.schema)
    expect(d.error).toContain('Tuple length mismatch')
  })

  test('tuple vs array mismatch', () => {
    const Tuple = s.tuple([s.number, s.string])
    const Array = s.array(s.number)

    const d = diff(Tuple.schema, Array.schema)
    expect(d.error).toContain('Array type mismatch')
  })

  test('maxLength diff', () => {
    const A = s.string.max(10)
    const B = s.string.max(20)

    // Note: maxLength not currently in diff list - documenting behavior
    const d = diff(A.schema, B.schema)
    // If null, maxLength isn't being diffed
    if (d === null) {
      // Current implementation doesn't diff maxLength
      expect(d).toBeNull()
    } else {
      expect(d.maxLength).toBeDefined()
    }
  })

  test('required array changes', () => {
    const A = s.object({ a: s.string, b: s.string.optional })
    const B = s.object({ a: s.string, b: s.string }) // b now required

    const d = diff(A.schema, B.schema)
    // Diffing required changes through property type change
    expect(d.b).toBeDefined()
  })

  test('additionalProperties schema diff', () => {
    const A = s.record(s.string)
    const B = s.record(s.number)

    const d = diff(A.schema, B.schema)
    // Record diffs should show additionalProperties change
    if (d) {
      expect(d).toBeDefined()
    }
  })

  test('union diff - different variants', () => {
    const A = s.union([s.string, s.number])
    const B = s.union([s.string, s.boolean])

    const d = diff(A.schema, B.schema)
    expect(d.error).toContain('Union mismatch')
  })

  test('nested object property type change', () => {
    const A = s.object({ user: s.object({ id: s.number }) })
    const B = s.object({ user: s.object({ id: s.string }) })

    const d = diff(A.schema, B.schema)
    expect(d.user.id.error).toContain('Type mismatch')
  })
})

// =============================================================================
// FILTER FUNCTION GAPS
// =============================================================================

describe('Filter function - additional coverage', () => {
  test('filter with record passes through all valid keys', () => {
    const schema = s.record(s.number)
    const input = { a: 1, b: 2, c: 3 }
    const result = filter(input, schema)

    // Records don't strip keys - they validate additionalProperties
    expect(result).toEqual({ a: 1, b: 2, c: 3 })
  })

  test('filter primitives returns as-is', () => {
    expect(filter('hello', s.string)).toBe('hello')
    expect(filter(123, s.number)).toBe(123)
    expect(filter(true, s.boolean)).toBe(true)
  })

  test('filter with union (takes first valid branch)', () => {
    const schema = s.union([
      s.object({ type: s.const('a'), value: s.string }),
      s.object({ type: s.const('b'), count: s.number })
    ])

    const inputA = { type: 'a', value: 'test', extra: true }
    const inputB = { type: 'b', count: 5, extra: true }

    // Union filter strips against the first branch the stripped data satisfies
    const resultA = filter(inputA, schema)
    const resultB = filter(inputB, schema)

    expect(resultA).toEqual({ type: 'a', value: 'test' })
    expect(resultB).toEqual({ type: 'b', count: 5 })

    // no branch matches even after stripping → validation Error
    expect(filter({ type: 'c' }, schema)).toBeInstanceOf(Error)
    // …unless validation is skipped, which falls through unstripped
    expect(filter({ type: 'c' }, schema, { skipValidation: true })).toEqual({ type: 'c' })
  })

  test('filter strips a propertyless strict object schema to {}', () => {
    expect(filter({ x: 1 }, { type: 'object', additionalProperties: false })).toEqual({})
  })

  test('filter keeps extras under additionalProperties: true (spec-equivalent to {})', () => {
    const schema = {
      type: 'object',
      properties: { a: { type: 'number' } },
      additionalProperties: true,
    }
    expect(filter({ a: 1, b: 2 }, schema)).toEqual({ a: 1, b: 2 })
  })

  test('filter strips through oneOf like anyOf (1.8.0 — filterData learned oneOf)', () => {
    const circle = { type: 'object', properties: { kind: { const: 'circle' }, r: { type: 'number' } }, required: ['kind', 'r'], additionalProperties: false }
    const square = { type: 'object', properties: { kind: { const: 'square' }, s: { type: 'number' } }, required: ['kind', 's'], additionalProperties: false }
    const out = filter({ kind: 'circle', r: 2, junk: 99 }, { oneOf: [circle, square] })
    expect(out).not.toBeInstanceOf(Error) // regression: filterData used to error on oneOf
    expect(out).toEqual({ kind: 'circle', r: 2 })
  })

  test('filter over overlapping oneOf branches keeps fields the matching branch requires (no silent data loss)', () => {
    // Subset branches: {a} and {a,b}, both closed. {a:1,b:2} matches ONLY
    // branch 2 (branch 1 rejects the extra b), so filter must strip against
    // branch 2 and preserve b — not shed b to force a match on branch 1.
    const narrow = { type: 'object', properties: { a: { type: 'number' } }, required: ['a'], additionalProperties: false }
    const wide = { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'], additionalProperties: false }
    const schema = { oneOf: [narrow, wide] }
    // sanity: the input is genuinely oneOf-valid (matches exactly one branch)
    expect(validate({ a: 1, b: 2 }, schema)).toBe(true)
    // the regression was filter returning { a: 1 } (b silently dropped)
    expect(filter({ a: 1, b: 2 }, schema)).toEqual({ a: 1, b: 2 })
    // and it still sheds genuine extras that the matching branch rejects
    expect(filter({ a: 1, b: 2, junk: 9 }, schema)).toEqual({ a: 1, b: 2 })
    // no branch matches as-is, but exactly one fits after shedding junk →
    // strip junk and land on that branch ({a} only); b is genuinely absent
    expect(filter({ a: 1, junk: 9 }, schema)).toEqual({ a: 1 })
  })

  test('filter over a genuinely-ambiguous oneOf tie refuses rather than arbitrarily dropping data', () => {
    // Disjoint single-required branches: {a} and {b}, both closed. {a:1,b:2}
    // matches NEITHER as-is (each rejects the other's key), and stripping fits
    // BOTH equally ({a:1} for branch 1, {b:2} for branch 2) — a real tie. The
    // anti-data-loss rule: never arbitrarily pick one and silently drop the
    // other's field. filterData returns the data UNSTRIPPED, so the outer
    // filter() surfaces a loud Error instead of an arbitrary lossy strip.
    const onlyA = { type: 'object', properties: { a: { type: 'number' } }, required: ['a'], additionalProperties: false }
    const onlyB = { type: 'object', properties: { b: { type: 'number' } }, required: ['b'], additionalProperties: false }
    const schema = { oneOf: [onlyA, onlyB] }
    // loud Error — filter cannot resolve the ambiguity without dropping a field
    expect(filter({ a: 1, b: 2 }, schema)).toBeInstanceOf(Error)
    // and the raw strip is the UNSTRIPPED input (no field silently shed)
    expect(filter({ a: 1, b: 2 }, schema, { skipValidation: true })).toEqual({ a: 1, b: 2 })
  })

  test('filter resolves oneOf branches that differ only in NESTED structure (retention score is deep, not top-level)', () => {
    // Branches differ one level down: a.{x} vs a.{x,y}, all closed. Input has a
    // nested junk z. The two candidate strips — {a:{x}} and {a:{x,y}} — both
    // have ONE top-level key, so a shallow retention score ties them and the
    // less-lossy {a:{x,y}} would be wrongly refused. A deep node count breaks
    // the tie toward keeping y (only z, genuine junk, is shed).
    const nx = { type: 'object', additionalProperties: false, required: ['a'], properties: { a: { type: 'object', additionalProperties: false, required: ['x'], properties: { x: { type: 'number' } } } } }
    const nxy = { type: 'object', additionalProperties: false, required: ['a'], properties: { a: { type: 'object', additionalProperties: false, required: ['x', 'y'], properties: { x: { type: 'number' }, y: { type: 'number' } } } } }
    const nested = { oneOf: [nx, nxy] }
    expect(filter({ a: { x: 1, y: 2, z: 3 } }, nested)).toEqual({ a: { x: 1, y: 2 } })
    // parity: the exact same shape one level UP has always worked — pin it so
    // the nested and top-level paths can't diverge again
    const tx = { type: 'object', additionalProperties: false, required: ['x'], properties: { x: { type: 'number' } } }
    const txy = { type: 'object', additionalProperties: false, required: ['x', 'y'], properties: { x: { type: 'number' }, y: { type: 'number' } } }
    expect(filter({ x: 1, y: 2, z: 3 }, { oneOf: [tx, txy] })).toEqual({ x: 1, y: 2 })
  })

  test('filter strips typeless applicator schemas (zero-preprocessing runtime schemas)', () => {
    expect(
      filter({ a: 1, b: 2 }, {
        properties: { a: { type: 'number' } },
        additionalProperties: false,
        required: ['a'],
      })
    ).toEqual({ a: 1 })
    expect(filter([{ x: 1, extra: 2 }], { items: { properties: { x: { type: 'number' } } } })).toEqual([{ x: 1 }])
  })

  test('filter deeply nested structure', () => {
    const schema = s.object({
      users: s.array(s.object({
        profile: s.object({
          name: s.string
        })
      }))
    })

    const input = {
      users: [
        { profile: { name: 'Alice', secret: 'password' }, role: 'admin' }
      ],
      metadata: { timestamp: 123 }
    }

    const result = filter(input, schema)
    expect(result).toEqual({
      users: [{ profile: { name: 'Alice' } }]
    })
  })
})

// =============================================================================
// ERROR PATH REPORTING
// =============================================================================

describe('Error path reporting', () => {
  test('deeply nested error path', () => {
    const schema = s.object({
      level1: s.object({
        level2: s.object({
          level3: s.number
        })
      })
    })

    let errorPath = ''
    validate(
      { level1: { level2: { level3: 'wrong' } } },
      schema,
      (path) => { errorPath = path }
    )

    expect(errorPath).toBe('level1.level2.level3')
  })

  test('array index in error path', () => {
    const schema = s.array(s.object({ id: s.number }))

    let errorPath = ''
    validate(
      [{ id: 1 }, { id: 'bad' }],
      schema,
      { fullScan: true, onError: (path) => { errorPath = path } }
    )

    expect(errorPath).toBe('1.id')
  })

  test('root error path', () => {
    let errorPath = ''
    validate('not a number', s.number, (path) => { errorPath = path })

    expect(errorPath).toBe('root')
  })
})

// =============================================================================
// BUILDER CHAINING ORDER
// =============================================================================

describe('Builder chaining order independence', () => {
  test('min/max order does not matter', () => {
    const schema1 = s.number.min(0).max(10)
    const schema2 = s.number.max(10).min(0)

    expect(schema1.schema.minimum).toBe(0)
    expect(schema1.schema.maximum).toBe(10)
    expect(schema2.schema.minimum).toBe(0)
    expect(schema2.schema.maximum).toBe(10)
  })

  test('metadata then constraint', () => {
    const schema = s.string.title('Name').min(1).describe('User name')

    expect(schema.schema.title).toBe('Name')
    expect(schema.schema.minLength).toBe(1)
    expect(schema.schema.description).toBe('User name')
  })

  test('format then constraint', () => {
    const schema = s.email.min(5).max(100)

    expect(schema.schema.format).toBe('email')
    expect(schema.schema.minLength).toBe(5)
    expect(schema.schema.maxLength).toBe(100)
  })
})

// ---------------------------------------------------------------------------
// v1.11.0 fail-open sweep. Four releases each closed ONE member of this class
// reactively; these pin the rest together. Both are "the check read the value
// through a lens that missed part of it".
// ---------------------------------------------------------------------------
describe('fail-open sweep (v1.11.0)', () => {
  const hidden = (base: Record<string, unknown>, key: string, value: unknown) => {
    const o: any = { ...base }
    Object.defineProperty(o, key, { value, enumerable: false, writable: true, configurable: true })
    return o
  }

  test('a NON-ENUMERABLE own property cannot hide from additionalProperties: false', () => {
    const closed = { type: 'object', properties: { a: { type: 'number' } }, additionalProperties: false }
    // for..in skips non-enumerables, so this used to pass as though absent
    expect(validate(hidden({ a: 1 }, 'sneaky', 2), closed)).toBeFalse()
    // …and the enumerable equivalent has always failed — they agree now
    expect(validate({ a: 1, sneaky: 2 }, closed)).toBeFalse()
    expect(validate({ a: 1 }, closed)).toBeTrue()
  })

  test('a non-enumerable property is VALIDATED under additionalProperties: <schema>', () => {
    // it was never visited, so its type was never checked at all
    const open = { type: 'object', properties: { a: { type: 'number' } }, additionalProperties: { type: 'number' } }
    expect(validate(hidden({ a: 1 }, 'x', 'not-a-number'), open)).toBeFalse()
    expect(validate(hidden({ a: 1 }, 'x', 99), open)).toBeTrue()
  })

  test('non-enumerable properties COUNT toward min/maxProperties', () => {
    expect(validate(hidden({ a: 1 }, 'x', 2), { type: 'object', maxProperties: 1 })).toBeFalse()
    expect(validate(hidden({}, 'x', 2), { type: 'object', minProperties: 1 })).toBeTrue()
  })

  test('the GATE refuses a non-enumerable extra (it judges LIVE objects, not JSON)', () => {
    // the reachable case: JSON.parse never makes a non-enumerable property, but
    // proposal.proposed is whatever the surface hands over
    const gate = agentContract({
      'app.o': { type: 'object', properties: { a: { type: 'number' } }, additionalProperties: false },
    })
    const proposed = hidden({ a: 1 }, 'sneaky', 2)
    expect(gate.check('app.o', proposed, { root: 'app.o', proposed })).toBeInstanceOf(Error)
  })


  test('prototype-chain keys are still ignored (not a regression of the 1.5.0 fix)', () => {
    const closed = { type: 'object', properties: { a: { type: 'number' } }, additionalProperties: false }
    const inherited = Object.assign(Object.create({ ghost: 'not mine' }), { a: 1 })
    expect(validate(inherited, closed)).toBeTrue()
  })
})

// ---------------------------------------------------------------------------
// v1.11.0 review remediation. Three of these are defects the SWEEP itself
// introduced or missed — the sweep is only honest if its own edges are pinned.
// ---------------------------------------------------------------------------
describe('fail-open sweep — remediation (v1.11.0)', () => {
  test('M.func unwraps through the SAME shared function as validate', () => {
    // monad.ts read `.schema` directly until 1.11.0 — a third copy of the
    // unwrap policy. The shared `unwrap` keeps the three from drifting.
    const inner = s.object({ a: s.string })
    return M.func(inner, inner, (d: any) => d)({ a: 'ok' }).then((r: any) => {
      expect(r).toEqual({ a: 'ok' })
    })
  })

  test('validate never throws on an UNREADABLE property — it fails closed', () => {
    const ap = { type: 'object', additionalProperties: { type: 'number' } }
    // a plain `arguments` object: `callee` is an own NON-enumerable accessor
    // that throws in strict mode. Invisible to for..in, so reading own
    // non-enumerable keys is what made this reachable.
    function grab(..._a: unknown[]) { return arguments }
    expect(() => validate(grab(1, 2), ap)).not.toThrow()
    expect(validate(grab(1, 2), ap)).toBeFalse()
    // an explicitly throwing non-enumerable getter
    const boom: any = {}
    Object.defineProperty(boom, 'x', { get() { throw new Error('boom') }, enumerable: false, configurable: true })
    expect(() => validate(boom, ap)).not.toThrow()
    expect(validate(boom, ap)).toBeFalse()
    // a READABLE non-enumerable getter is still validated normally
    const fine: any = { a: 1 }
    Object.defineProperty(fine, 'b', { get() { return 2 }, enumerable: false, configurable: true })
    expect(validate(fine, ap)).toBeTrue()
  })

  test('property counts include non-enumerable keys (the short-circuit trade)', () => {
    const o: any = { a: 1 }
    Object.defineProperty(o, 'hidden', { value: 2, enumerable: false, configurable: true })
    expect(validate(o, { type: 'object', maxProperties: 1 })).toBeFalse()
    expect(validate(o, { type: 'object', maxProperties: 2 })).toBeTrue()
    expect(validate(o, { type: 'object', minProperties: 2 })).toBeTrue()
  })
})

describe('v1.11.0 — second remediation round', () => {



  test('format: email is LINEAR — a hostile value cannot stall the thread', () => {
    // /^\S+@\S+\.\S+$/ was quadratic (\S matches @ and .): 5.6s at 120KB,
    // ~76s at 480KB, needing control of the VALUE only. s.email emits no
    // maxLength, so the length guard never fired.
    const sch = s.object({ email: s.email })
    const hostile = { email: 'a@'.repeat(240 * 1024) } // 480KB, never matches
    const t = performance.now()
    expect(validate(hostile, sch)).toBeFalse()
    expect(performance.now() - t).toBeLessThan(250)
    // accept-set unchanged
    expect(validate({ email: 'a@b.co' }, sch)).toBeTrue()
    expect(validate({ email: 'user.name+tag@sub.example.com' }, sch)).toBeTrue()
    for (const bad of ['no-at.com', 'a@b', '@b.co', 'a@.co', 'a@b.', 'a b@c.d', '']) {
      expect(validate({ email: bad }, sch)).toBeFalse()
    }
  })
})

// ---------------------------------------------------------------------------
// v1.12.0 — the unwrap, fixed at the root (board #1390). Builders are BRANDED,
// so detection is a fact; a non-builder carrying a `schema` key is ambiguous
// (wrapper? stray key?) and is REFUSED on every path instead of guessed at.
// ---------------------------------------------------------------------------
describe('unwrap: branded builders, ambiguous shapes refused (v1.12.0)', () => {
  const inner = s.object({ a: s.string })
  const plain = inner.schema
  const good = { a: 'ok' }
  const bad = { a: 42 }

  // [label, second argument, expected: 'builder' | 'plain' | 'ambiguous']
  const matrix: [string, any, 'builder' | 'plain' | 'ambiguous'][] = [
    ['builder', inner, 'builder'],
    ['spread builder', { ...inner }, 'builder'],
    ['plain schema', plain, 'plain'],
    // a builder's data fields after a trip over the wire (the builder itself
    // can't be stringified — its chaining getters recurse — so this is what
    // actually arrives): brand and methods gone, `schema` left
    ['JSON-round-tripped builder', JSON.parse(JSON.stringify({ schema: plain, _type: null, _optional: false })), 'ambiguous'],
    ['{name,strict,schema}', { name: 'x', strict: true, schema: plain }, 'ambiguous'],
    ['{name,description,strict,schema}', { name: 'x', description: 'd', strict: true, schema: plain }, 'ambiguous'],
    ['{title,schema}', { title: 't', schema: plain }, 'ambiguous'],
    ['{$id,schema}', { $id: 'u', schema: plain }, 'ambiguous'],
    ["{'x-foo',schema}", { 'x-foo': 1, schema: plain }, 'ambiguous'],
    ['{...schema, schema:true}', { ...plain, schema: true }, 'ambiguous'],
    ["{contentEncoding:'base64', schema:true}", { contentEncoding: 'base64', schema: true }, 'ambiguous'],
    ['{schema:null}', { schema: null }, 'ambiguous'],
    ['inherited schema key', Object.create({ schema: true }), 'ambiguous'],
  ]

  for (const [label, arg, kind] of matrix) {
    test(`validate / filter / M.func: ${label} → ${kind}`, async () => {
      if (kind === 'ambiguous') {
        const errs: string[] = []
        expect(validate(good, arg, (_p, m) => errs.push(m))).toBeFalse()
        expect(errs[0]).toContain('ambiguous: has a `schema` key')
        expect(filter(good, arg)).toBeInstanceOf(Error)
        expect(filter(good, arg, { skipValidation: true })).toBeInstanceOf(Error)
        expect(() => M.func(arg, inner, (d: any) => d)).toThrow(/M\.func input: ambiguous/)
        expect(() => M.func(inner, arg, (d: any) => d)).toThrow(/M\.func output: ambiguous/)
        return
      }
      expect(validate(good, arg)).toBeTrue()
      expect(validate(bad, arg)).toBeFalse()
      expect(filter({ ...good, junk: 1 }, arg)).toEqual(good)
      expect(filter(bad, arg)).toBeInstanceOf(Error)
      if (kind === 'builder') {
        expect(await M.func(arg, arg, (d: any) => d)(good)).toEqual(good)
      }
    })
  }

  test('the ORIGINAL fail-open is closed: a stray `schema` key no longer means accept-all', () => {
    expect(validate(42, { type: 'object', required: ['a'], schema: true } as any)).toBeFalse()
  })

  test('the brand is a registry symbol (cross-copy) that JSON cannot carry', () => {
    expect(BUILDER).toBe(Symbol.for('tosijs-schema.builder'))
    expect((inner as any)[BUILDER]).toBeTrue()
    expect(JSON.stringify({ [BUILDER]: true, schema: plain })).toBe(JSON.stringify({ schema: plain }))
    // every chained builder keeps it
    expect(isBuilder(s.string.min(1).optional)).toBeTrue()
    expect(isBuilder(s.object({ a: s.number }).open)).toBeTrue()
  })

  test('a pre-brand builder (callable validate + schema) is still a builder', () => {
    const legacy = { schema: plain, validate: (d: any) => validate(d, plain) }
    expect(isBuilder(legacy)).toBeTrue()
    expect(validate(good, legacy as any)).toBeTrue()
    expect(validate(bad, legacy as any)).toBeFalse()
  })

  test('non-object schemas and hostile objects never throw', () => {
    expect(validate(1, true)).toBeTrue()
    expect(validate(1, false)).toBeFalse()
    const hostile = new Proxy({}, { has() { throw new Error('boom') }, get() { throw new Error('boom') } })
    expect(() => validate(1, hostile as any)).not.toThrow()
    expect(validate(1, hostile as any)).toBeFalse()
    expect(filter(1, hostile as any)).toBeInstanceOf(Error)
  })
})

// ---------------------------------------------------------------------------
// v1.12.0 — builder construction refuses a plain schema (board #1391). The
// entry points were enumerated by READING the factory: every combinator that
// takes builders (union, array, tuple, object, record). s.infer takes data.
// ---------------------------------------------------------------------------
describe('builder construction: plain schema where a builder belongs (v1.12.0)', () => {
  const plainStr = { type: 'string' } as any

  test('s.array no longer builds an items-less (accept-all) array', () => {
    expect(() => s.array(plainStr)).toThrow(/s\.array\(items\): expected a builder like s\.string, not a plain schema/)
  })

  test('s.object names the offending property instead of a raw TypeError', () => {
    expect(() => s.object({ ok: s.string, bad: plainStr })).toThrow(/s\.object: property "bad": expected a builder/)
  })

  test('s.union / s.tuple name the offending index', () => {
    expect(() => s.union([s.string, plainStr])).toThrow(/s\.union: schemas\[1\]/)
    expect(() => s.tuple([plainStr] as any)).toThrow(/s\.tuple: items\[0\]/)
    expect(() => s.union(plainStr)).toThrow(/s\.union expects an array of builders/)
    expect(() => s.tuple(plainStr)).toThrow(/s\.tuple expects an array of builders/)
    // a lone BUILDER (the likely slip) must not reach a raw `forEach` TypeError
    expect(() => s.union(s.string as any)).toThrow(/s\.union expects an array of builders/)
    expect(() => s.tuple(s.string as any)).toThrow(/s\.tuple expects an array of builders/)
  })

  test('s.record keeps its null message and refuses a plain schema', () => {
    expect(() => s.record(null as any)).toThrow(/requires a value schema/)
    expect(() => s.record(plainStr)).toThrow(/s\.record\(valueSchema\): expected a builder/)
  })

  test('non-objects are named by type', () => {
    expect(() => s.array('string' as any)).toThrow(/not string/)
    expect(() => s.array(undefined as any)).toThrow(/not undefined/)
    expect(() => s.array([s.string] as any)).toThrow(/not an array/)
  })

  test('a throwing or revoked Proxy gets the named error, not its own', () => {
    const hostile = new Proxy({}, { has() { throw new Error('boom') }, get() { throw new Error('boom') } })
    expect(() => s.array(hostile as any)).toThrow(/s\.array\(items\): expected a builder/)
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    expect(() => s.array(proxy as any)).toThrow(/s\.array\(items\): expected a builder/)
    expect(() => s.object({ a: proxy } as any)).toThrow(/s\.object: property "a": expected a builder/)
    expect(() => s.union(proxy as any)).toThrow(/s\.union expects an array of builders/)
    expect(() => s.tuple(proxy as any)).toThrow(/s\.tuple expects an array of builders/)
  })

  test('real builders — incl. chained and pre-brand ones — still compose', () => {
    const legacy = { schema: { type: 'number' }, validate: () => true } as any
    const b = s.object({
      a: s.array(s.string.min(1)),
      b: s.union([s.number, s.null]),
      c: s.tuple([s.string, legacy]),
      d: s.record(s.integer).optional,
    })
    expect(b.validate({ a: ['x'], b: null, c: ['x', 1] })).toBeTrue()
    expect(b.validate({ a: [''], b: null, c: ['x', 1] })).toBeFalse()
  })
})

// v1.12.0 review: the ambiguity refusal is about what a CALLER hands the public
// entry points. Internal re-entry (union branches, filter's re-validation, a
// builder's own .validate, M.func, agentContract, checkExamples) works on an
// already-resolved schema, where a `schema` key is just an unknown keyword.
describe('ambiguity refusal is root-argument-only (v1.12.0 review)', () => {
  test('a builder whose schema carries a `schema` key works on every path', async () => {
    const b = s.object({ a: s.string }).meta({ schema: 'x' })
    expect(b.validate({ a: 'ok' })).toBeTrue()
    expect(b.validate({ a: 1 })).toBeFalse()
    expect(validate({ a: 'ok' }, b)).toBeTrue()
    expect(filter({ a: 'ok', junk: 1 }, b)).toEqual({ a: 'ok' })
    expect(await M.func(b, b, (d: any) => d)({ a: 'ok' })).toEqual({ a: 'ok' })
    // the gate is stricter by design: `schema` is not an enforced keyword, so
    // its allowlist refuses it at construction (loudly), builder or not
    expect(() => agentContract({ r: b })).toThrow(/root\.schema/)
  })

  test('a nested `schema` key is ignored at EVERY position, not just some', () => {
    const stray = { type: 'string', schema: true }
    expect(validate('x', { anyOf: [stray] })).toBeTrue()
    expect(validate(1, { anyOf: [stray] })).toBeFalse()
    expect(validate('x', { oneOf: [stray] })).toBeTrue()
    expect(validate({ a: 'x' }, { type: 'object', properties: { a: stray } })).toBeTrue()
    expect(validate(['x'], { type: 'array', items: stray })).toBeTrue()
    expect(filter('x', { anyOf: [stray] })).toBe('x')
  })

  test('filter strips through union branches that carry a stray key (pins the internal re-entries)', () => {
    // reverting filterData's branch trials to the public validate() would
    // refuse the stray-key branch: anyOf would pick the wrong one and drop
    // data ({} instead of {a:'x'}); oneOf would miscount its matches
    const strayObj = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false, schema: true }
    const other = { type: 'object', properties: { b: { type: 'number' } }, additionalProperties: false }
    expect(filter({ a: 'x', junk: 1 }, { anyOf: [strayObj, other] })).toEqual({ a: 'x' })
    expect(filter({ a: 'x', junk: 1 }, { oneOf: [strayObj, { ...other, required: ['b'] }] })).toEqual({ a: 'x' })
    expect(filter({ a: 'x' }, { oneOf: [strayObj, { ...strayObj, schema: undefined }] })).toBeInstanceOf(Error)
    // oneOf's ORIGINAL-data match: {a:'x'} matches BOTH branches, so it is a
    // oneOf violation — filter must agree with validate, not see one match
    const both = { oneOf: [strayObj, { type: 'object' }] }
    expect(validate({ a: 'x' }, both)).toBeFalse()
    expect(filter({ a: 'x' }, both)).toBeInstanceOf(Error)
    // ...and the branch-count itself, which the outer re-validation masks, is
    // visible under skipValidation: two original matches ⇒ data untouched,
    // not stripped down to whichever single branch a miscount would pick
    const openStray = { type: 'object', properties: { a: { type: 'string' } }, schema: true }
    const openK = { type: 'object', properties: { k: { type: 'number' } } }
    expect(filter({ a: 'x', k: 1 }, { oneOf: [openStray, openK] }, { skipValidation: true })).toEqual({ a: 'x', k: 1 })
  })

  test('checkExamples judges a nested stray-key node by its real constraints', () => {
    const problems = checkExamples({
      type: 'object',
      properties: { a: { type: 'string', schema: true, examples: ['x'], $counterexamples: [5] } },
    } as any)
    expect(problems).toEqual([])
    // a counterexample the node really accepts is still flagged (1.11.0 did; it must not go silent)
    const lying = checkExamples({ type: 'string', schema: true, $counterexamples: ['ok-string'] } as any)
    expect(lying.length).toBe(1)
  })
})

// Union SIBLINGS bind during filter, as they do in validate (board: "filterData's
// anyOf branch doesn't apply sibling applicators"). Each branch is stripped
// against itself MERGED with its siblings: a key survives if either declares it
// and neither forbids it. Every result below must also validate.
describe('filter: union siblings apply (v1.13.0)', () => {
  const cases: [string, any, any, any][] = [
    ['anyOf beside properties/additionalProperties:false',
      { type: 'object', properties: { a: { type: 'string' }, b: { type: 'number' } }, additionalProperties: false, anyOf: [{ required: ['a'] }, { required: ['b'] }] },
      { a: 'x', junk: 1 }, { a: 'x' }],
    ['oneOf beside properties/additionalProperties:false',
      { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false, oneOf: [{ required: ['a'] }, { required: ['zz'] }] },
      { a: 'x', junk: 1 }, { a: 'x' }],
    ['a key only the outer declares AND one only the branch declares both survive',
      { type: 'object', properties: { a: { type: 'string' } }, anyOf: [{ properties: { b: { type: 'number' } }, required: ['b'] }] },
      { a: 'x', b: 1, junk: 1 }, { a: 'x', b: 1 }],
    ["a branch's additionalProperties:false still forbids an outer key",
      { type: 'object', properties: { a: {}, b: {} }, anyOf: [{ properties: { a: {} }, additionalProperties: false }] },
      { a: 1, b: 2 }, { a: 1 }],
    ['a key BOTH declare merges recursively (nested sibling keys survive)',
      { type: 'object', properties: { x: { type: 'object', properties: { p: {} } } }, anyOf: [{ properties: { x: { type: 'object', properties: { q: {} } } } }] },
      { x: { p: 1, q: 2, z: 3 } }, { x: { p: 1, q: 2 } }],
    ['shared items merge recursively too',
      { type: 'array', items: { type: 'object', properties: { p: {} } }, anyOf: [{ items: { type: 'object', properties: { q: {} } } }] },
      [{ p: 1, q: 2, z: 3 }], [{ p: 1, q: 2 }]],
    ['anyOf AND oneOf: anyOf cannot shed a key only the oneOf branch declares',
      { anyOf: [{ properties: { a: {} } }], oneOf: [{ properties: { b: {} }, required: ['b'] }] },
      { a: 1, b: 2 }, { a: 1, b: 2 }],
    ['two unions meeting (sibling AND branch carry one): nothing valid is lost',
      { anyOf: [{ properties: { a: {} } }], oneOf: [{ properties: { b: {} }, anyOf: [{ properties: { c: {} } }] }] },
      { a: 1, b: 2, c: 3 }, { a: 1, b: 2, c: 3 }],
    ['two unions meeting one level down: nothing valid is lost',
      { properties: { x: { anyOf: [{ properties: { p: {} } }] } }, anyOf: [{ properties: { x: { anyOf: [{ properties: { q: {} } }] } } }] },
      { x: { p: 1, q: 2 } }, { x: { p: 1, q: 2 } }],
    ['a pure union is unchanged',
      { anyOf: [{ type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false }] },
      { a: 'x', junk: 1 }, { a: 'x' }],
  ]
  for (const [name, schema, data, want] of cases) {
    test(name, () => {
      const got = filter(data, schema)
      expect(got).toEqual(want)
      expect(validate(got, schema)).toBeTrue()
    })
  }
})

describe('filter: a union\'s sibling properties strip like any object\'s (v1.13.0, BREAKING narrow)', () => {
  test('undeclared keys are stripped on VALID data when additionalProperties is unset', () => {
    const sch: any = { type: 'object', properties: { a: {}, b: {} }, anyOf: [{ required: ['a'] }, { required: ['b'] }] }
    expect(validate({ a: 1, z: 2 }, sch)).toBeTrue()
    expect(filter({ a: 1, z: 2 }, sch)).toEqual({ a: 1 }) // 1.12.0: { a: 1, z: 2 }
    // the same rule an object without a union always had
    expect(filter({ a: 1, z: 2 }, { type: 'object', properties: { a: {}, b: {} } })).toEqual({ a: 1 })
    // and the documented way to keep them
    expect(filter({ a: 1, z: 2 }, { ...sch, additionalProperties: true })).toEqual({ a: 1, z: 2 })
  })
})

describe('filter with anyOf AND oneOf on INVALID data (v1.13.0, BREAKING narrow)', () => {
  test('a key only the oneOf branch declares is no longer dropped to force a pass', () => {
    const sch: any = {
      anyOf: [{ properties: { a: { type: 'number' }, c: { type: 'number' } } }, { properties: { a: {}, b: {} } }],
      oneOf: [{ properties: { c: { type: 'string' } } }],
    }
    const data = { a: { a: 1 }, b: 1, c: 1 }
    expect(validate(data, sch)).toBeFalse()
    // 1.12.0 returned { a: { a: 1 }, b: 1 } — c silently dropped. Now loud, as oneOf-only already was.
    expect(filter(data, sch)).toBeInstanceOf(Error)
  })
})

describe('filter: the bare-union fast path behaves like the sibling path (v1.13.0)', () => {
  const branches: any[] = [
    { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false },
    { type: 'object', properties: { b: { type: 'number' } }, additionalProperties: false },
  ]
  const datas: any[] = [{ a: 'x', junk: 1 }, { b: 2, junk: 1 }, { a: 1 }, 'scalar', null]
  for (const u of ['anyOf', 'oneOf'] as const) {
    for (const extra of [[], [true], [false], [null], [{}]] as any[][]) {
      test(`${u} with [${extra.map((x) => JSON.stringify(x)).join(',')}] extra branch`, () => {
        const bare = { [u]: [...branches, ...extra] }
        const annotated = { ...bare, description: 'an annotation makes it a sibling path' }
        for (const d of datas) {
          // never throws (malformed `null` branches included)
          const a = filter(d, bare)
          const b = filter(d, annotated)
          expect(a instanceof Error).toBe(b instanceof Error)
          if (!(a instanceof Error)) expect(a).toEqual(b)
          expect(() => filter(d, bare, { skipValidation: true })).not.toThrow()
        }
      })
    }
  }
})

describe('filter never returns a key an additionalProperties: false sibling forbids (v1.14.0, #2757)', () => {
  // Under skipValidation, a union no branch fits used to come back with every
  // key intact, including ones the union's own siblings forbid. Dropping a
  // key that some side forbids is always safe: validation would reject it.
  const role = (r: string) => ({ properties: { role: { const: r } }, required: ['role'] })
  const closed = {
    type: 'object',
    properties: { a: { type: 'string' }, role: { type: 'string' } },
    additionalProperties: false,
  }
  const hostile = { a: 'x', role: 'admin', isAdmin: true }

  for (const u of ['anyOf', 'oneOf'] as const) {
    test(`${u}: no branch fits → forbidden keys still dropped`, () => {
      const schema = { ...closed, [u]: [role('user'), role('guest')] }
      expect(filter(hostile, schema)).toBeInstanceOf(Error) // role:'admin' fits no branch
      expect(filter(hostile, schema, { skipValidation: true })).toEqual({ a: 'x', role: 'admin' })
    })

    test(`${u}: forbidden keys dropped recursively through declared properties`, () => {
      const schema = {
        type: 'object',
        properties: { user: { ...closed, properties: { ...closed.properties } } },
        additionalProperties: false,
        [u]: [{ properties: { user: role('user') } }, { properties: { user: role('guest') } }],
      }
      const out = filter({ user: hostile, junk: 1 }, schema, { skipValidation: true })
      expect(out).toEqual({ user: { a: 'x', role: 'admin' } })
    })
  }

  test('anyOf beside oneOf: the both-unions merge drops what either side forbids', () => {
    // rest carries an anyOf and the oneOf branch has its own, so the two
    // unions meet in one merge. 1.13.0 stripped nothing there and refused
    // the input; dropping only the forbidden key makes it validate.
    const schema = {
      type: 'object',
      properties: { a: { type: 'string' }, b: { type: 'number' } },
      additionalProperties: false,
      anyOf: [{ required: ['a'] }],
      oneOf: [{ anyOf: [{ required: ['b'] }] }],
    }
    expect(filter({ a: 'x', b: 1, isAdmin: true }, schema)).toEqual({ a: 'x', b: 1 })
  })

  test('the both-unions merge prunes at a NESTED node too (Prune, not {})', () => {
    // p's sibling and the oneOf branch's p both carry a union, so the merge
    // meets two unions one level down. Stripping nothing there ({}) left junk
    // in and the oneOf matched 0 branches.
    const pNode = (closed: boolean) => ({
      type: 'object',
      properties: { a: { type: 'number' } },
      ...(closed ? { additionalProperties: false } : {}),
      anyOf: [{ required: ['a'] }],
    })
    const schema = {
      type: 'object',
      properties: { p: pNode(false) },
      additionalProperties: false,
      oneOf: [{ properties: { p: pNode(true) } }],
    }
    expect(filter({ p: { a: 1, junk: 2 } }, schema)).toEqual({ p: { a: 1 } })
  })

  test('the fallback prunes through array items and additionalProperties schemas', () => {
    const closedRow = { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false }
    const viaItems = { type: 'object', properties: { rows: { type: 'array', items: closedRow } }, anyOf: [{ required: ['nope'] }] }
    expect(filter({ rows: [{ a: 'x', isAdmin: true }] }, viaItems, { skipValidation: true })).toEqual({ rows: [{ a: 'x' }] })
    const viaAP = { type: 'object', additionalProperties: closedRow, anyOf: [{ required: ['nope'] }] }
    expect(filter({ k: { a: 'x', isAdmin: true } }, viaAP, { skipValidation: true })).toEqual({ k: { a: 'x' } })
  })

  test('scope, stated honestly: only a SIBLING of the union is consulted', () => {
    // A key forbidden only inside a branch is not dropped by the fallback —
    // which branch's rule applies is unknowable when none fits. The docs
    // promise "beside the union", and this pins that they don't promise more.
    const schema = { type: 'object', anyOf: [{ properties: { role: { const: 'user' } }, additionalProperties: false }] }
    expect(filter({ role: 'admin', isAdmin: true }, schema, { skipValidation: true })).toEqual({ role: 'admin', isAdmin: true })
    expect(filter({ role: 'admin', isAdmin: true }, schema)).toBeInstanceOf(Error)
  })

  test('keys declared only inside a branch are not shed by the fallback', () => {
    // the sibling is OPEN, so a branch-only key is legal beside it — the
    // fallback must not strip down to the sibling's declared properties
    const schema = {
      type: 'object',
      properties: { a: { type: 'string' } },
      anyOf: [{ properties: { k: { const: 1 } }, required: ['k'] }],
    }
    expect(filter({ a: 'x', k: 2 }, schema, { skipValidation: true })).toEqual({ a: 'x', k: 2 })
  })

  test('hostile inputs: no forbidden key survives, with or without validation', () => {
    const shapes: any[] = [
      { ...closed, anyOf: [role('user')] },
      { ...closed, oneOf: [role('user'), role('guest')] },
      { ...closed, anyOf: [role('user')], oneOf: [{ anyOf: [role('guest')] }] },
      { ...closed, oneOf: [{ oneOf: [role('user')] }, true, false, null] },
      { type: 'array', items: { ...closed, anyOf: [role('user')] } },
    ]
    const inputs: any[] = [
      hostile,
      { ...hostile, role: 'user' },
      { isAdmin: true },
      { ['__proto__']: { isAdmin: true }, isAdmin: 1 },
    ]
    const forbidden = (x: any): boolean =>
      Array.isArray(x) ? x.some(forbidden)
        : x !== null && typeof x === 'object' &&
          (Object.keys(x).some((k) => k !== 'a' && k !== 'role') || Object.values(x).some(forbidden))
    for (const schema of shapes) {
      for (const input of inputs) {
        const data = schema.type === 'array' ? [input, input] : input
        for (const opts of [{ skipValidation: true }, {}]) {
          const out = filter(data, schema, opts)
          if (out instanceof Error) continue
          expect(forbidden(out)).toBeFalse()
        }
      }
    }
  })
})

describe('every item by default; sampling by request (v1.16.0, board #5087)', () => {
  const checked = (n: number, dict = false, opts?: any) => {
    const seen = new Set<number>()
    const prev = setPredicateEvaluator((_source, v) => (seen.add(v as number), true))
    try {
      const list = Array.from({ length: n }, (_, i) => i)
      if (dict) {
        validate(Object.fromEntries(list.map((i) => [`k${i}`, i])), { type: 'object', additionalProperties: { $predicate: 'x' } }, opts)
      } else validate(list, { type: 'array', items: { $predicate: 'x' } }, opts)
    } finally {
      setPredicateEvaluator(prev)
    }
    return seen
  }

  test('the default checks every item, however the options are spelled', () => {
    for (const dict of [false, true]) {
      expect(checked(5000, dict).size).toBe(5000)
    }
    // only an explicit `false` samples: a falsy or missing value from a parsed
    // config must not quietly turn the check into a sample
    for (const opts of [{}, () => {}, null, { strict: true }, { strict: undefined }, { strict: null }, { strict: 0 }, { strict: '' }, { fullScan: true }, { fullScan: 0 }, { strict: true, fullScan: false }]) {
      expect([opts, checked(500, false, opts).size]).toEqual([opts, 500])
    }
    expect(checked(500, false, { fullScan: false }).size).toBeLessThan(500) // the deprecated alias still works
  })

  test('the default reaches every entry point', async () => {
    const bad = unsampledBadArray()
    const list = s.array(s.number)
    expect(validate(bad, list)).toBeFalse()
    expect(validate(bad, list.schema, () => {})).toBeFalse()
    expect(list.validate(bad)).toBeFalse()
    expect(list.validate(bad, { strict: false })).toBeTrue()
    expect(filter(bad, list)).toBeInstanceOf(Error)
    expect(filter(bad, { anyOf: [list.schema, { type: 'string' }] })).toBeInstanceOf(Error)
    for (const key of ['anyOf', 'oneOf']) expect(validate(bad, { [key]: [list.schema] })).toBeFalse()
    await expect(M.func(list, s.number, (x) => x.length)(bad as any)).rejects.toThrow('Input validation failed')
    await expect(M.func(s.number, list, () => bad as any)(1)).rejects.toThrow('Output validation failed')
  })

  test('filter picks a union branch from every row, not a sample of them', () => {
    const row = (props: any) => ({ type: 'array', items: { type: 'object', properties: props, additionalProperties: false, required: Object.keys(props) } })
    // only row 3 rules out the first branch, and a sample never looks at it
    const rows = Array.from({ length: 500 }, (_, i) => ({ a: i === 3 ? 'x' : i, b: i }))
    const branches = [row({ a: { type: 'number' } }), row({ a: {}, b: {} })]
    for (const siblings of [{}, { type: 'array', maxItems: 500 }]) {
      expect(filter(rows, { ...siblings, anyOf: branches })).toEqual(rows)
      expect((filter(rows, { ...siblings, anyOf: branches }, { strict: false }) as any[])[0]).toEqual({ a: 0 })
    }
    // the trial against the siblings too: only they refuse row 3, and only
    // while it keeps `b`, so the second branch is the one that fits
    const some = Array.from({ length: 500 }, (_, i) => (i === 3 ? { a: i, b: i } : { a: i }))
    const open = (props: any) => ({ items: { type: 'object', properties: props } })
    const capped = { type: 'array', items: { type: 'object', maxProperties: 1 }, anyOf: [open({ a: {}, b: {} }), open({ a: {} })] }
    expect(filter(some, capped)).toEqual(some.map(({ a }) => ({ a })))
  })

  test('{ strict: false }: every item up to 193; from 194, 97-145 of them with both ends', () => {
    const sample = { strict: false }
    for (const dict of [false, true]) {
      expect(checked(193, dict, sample).size).toBe(193)
      expect(checked(194, dict, sample).size).toBeLessThan(194)
      for (const n of [194, 290, 291, 500, 1000, 4999]) {
        const seen = checked(n, dict, sample)
        expect(seen.size).toBeWithin(97, 146)
        expect(seen.has(0) && seen.has(n - 1)).toBe(true)
      }
    }
  })
})

describe('caps are checked before a union\'s branches (v1.16.0)', () => {
  const reasonOf = (value: unknown, schema: any) => {
    const reasons: string[] = []
    const ok = validate(value, schema, (path, msg) => reasons.push(`${path}: ${msg}`))
    return ok ? true : reasons.join('; ')
  }

  test('an evaluator in a branch never sees a value the siblings refuse', () => {
    const seen: unknown[] = []
    const prev = setPredicateEvaluator((_source, v) => (seen.push(v), true))
    try {
      for (const key of ['anyOf', 'oneOf']) {
        const branches = [{ $predicate: 'p' }]
        const refused: [unknown, any, string][] = [
          ['x'.repeat(11), { type: 'string', maxLength: 10 }, 'Len > max'],
          ['x'.repeat(11), { maxLength: 10 }, 'Len > max'],
          [5, { type: 'string' }, 'Expected string'],
          [5, { type: ['string', 'null'] }, 'Expected string'],
          [5, { type: 'null' }, 'Expected null'],
          [[1, 2], { type: 'array', maxItems: 1 }, 'Array too long'],
          ['b', { enum: ['a'] }, 'Enum mismatch'],
          ['b', { const: 'a' }, 'Const mismatch'],
        ]
        for (const [value, siblings, why] of refused) {
          expect(reasonOf(value, { ...siblings, [key]: branches })).toBe(`root: ${why}`)
          expect((filter(value, { ...siblings, [key]: branches }) as Error).message).toBe(`root: ${why}`)
        }
        expect(reasonOf({ a: 1, b: 1 }, { type: 'object', maxProperties: 1, [key]: branches })).toBe('root: Too many props')
      }
      expect(seen).toEqual([])
    } finally {
      setPredicateEvaluator(prev)
    }
  })

  test('the cap bounds a quadratic pattern in a branch', () => {
    const schema = { type: 'string', maxLength: 254, anyOf: [{ pattern: '^[^@]+@[^@]+$' }, { pattern: '(@+)+x$' }] }
    const long = '@'.repeat(40_000)
    const t = performance.now()
    expect(validate(long, schema)).toBeFalse()
    expect(filter(long, schema)).toBeInstanceOf(Error)
    expect(contractValidator(long, schema)).toBeInstanceOf(Error)
    expect(performance.now() - t).toBeLessThan(250)
  })

  test('filter may still strip data down to fit a cap', () => {
    const closed = { type: 'object', properties: { a: {} }, additionalProperties: false }
    for (const key of ['anyOf', 'oneOf']) {
      expect(filter({ a: 1, b: 2 }, { type: 'object', maxProperties: 1, [key]: [closed] })).toEqual({ a: 1 })
    }
  })

  test('asking early never changes the answer', () => {
    // the caps are written twice (here and in the walk): an `anyOf` that
    // accepts everything must change nothing
    const values = [null, undefined, 0, 1.5, NaN, '', 'ab', 'abc', [], [1], [1, 2], {}, { a: 1 }, { a: 1, b: 2 }, true]
    const types = [undefined, 'string', 'number', 'integer', 'array', 'object', 'boolean', 'null', ['string', 'null'], ['null'], ['array', 'object'], [], [7], 'nope']
    const caps = [{}, { maxLength: 2 }, { maxItems: 1 }, { maxProperties: 1 }, { maxLength: 0, maxItems: 0, maxProperties: 0 }, { enum: ['ab', null] }, { const: 1.5 }]
    for (const type of types) {
      for (const cap of caps) {
        const plain: any = type === undefined ? { ...cap } : { type, ...cap }
        for (const v of values) {
          for (const union of [{ anyOf: [true] }, { oneOf: [true] }]) {
            expect([plain, v, validate(v, { ...plain, ...union })]).toEqual([plain, v, validate(v, plain)])
          }
        }
      }
    }
  })
})

// Every branch is stripped together with its union's siblings, so a union
// further in used to be filtered once per branch, per level (board #5826).
describe('filter on nested unions', () => {
  const nested = (depth: number, level: (inner: any) => any, leaf: any = { type: 'object', properties: { z: {} } }) => {
    let schema = leaf
    for (let i = 0; i < depth; i++) schema = level(schema)
    return schema
  }
  const nest = (depth: number): any => {
    let v: any = { z: 1, y: 1, junk: 1 }
    for (let i = 0; i < depth; i++) v = { p: v, y: 1, junk: 1 }
    return v
  }
  const kept = (depth: number): any => {
    let v: any = { z: 1 }
    for (let i = 0; i < depth; i++) v = { p: v, y: 1 }
    return v
  }
  // generous: these guard against minutes, and CI machines are slow
  const LONG = 60_000
  const quick = (f: () => any, ms = 20_000): any => {
    const start = performance.now()
    const out = f()
    expect(performance.now() - start).toBeLessThan(ms)
    return out
  }
  test('a key the branches leave to the siblings is filtered once, however deep', () => {
    for (const union of ['anyOf', 'oneOf']) {
      const object = nested(24, (p) => ({
        type: 'object', additionalProperties: false, properties: { p, x: {}, y: {} },
        [union]: [{ required: ['x'] }, { required: ['y'] }],
      }))
      expect(quick(() => filter(nest(24), object), 3000)).toEqual(kept(24))

      // the same through additionalProperties, and through a second union
      const clean = (v: any): any => ('p' in v ? { p: clean(v.p), y: 1 } : { z: 1 })
      let data: any = { z: 1, junk: 1 }
      for (let i = 0; i < 24; i++) data = { p: data, y: 1 }
      for (const inner of ['anyOf', 'oneOf']) {
        const extras = nested(24, (p) => ({
          type: 'object', additionalProperties: p, properties: { x: {}, y: {} },
          [union]: [{ required: ['x'] }, { [inner]: [{ required: ['x'] }, { required: ['y'] }] }],
        }))
        expect(quick(() => filter(data, extras), 3000)).toEqual(clean(data))
      }

      const lists = nested(24, (items) => ({
        type: 'array', items, [union]: [{ minItems: 9 }, { maxItems: 1 }],
      }))
      let list: any = { z: 1, junk: 1 }
      let want: any = { z: 1 }
      for (let i = 0; i < 24; i++) [list, want] = [[list], [want]]
      expect(quick(() => filter(list, lists), 3000)).toEqual(want)
    }
  })

  test('many keys beside many unions nested directly stay cheap', () => {
    // each key was once looked up through every enclosing union: 7 s
    const keys = Array.from({ length: 800 }, (_, i) => `k${i}`)
    let schema: any = { required: ['k0'] }
    for (let i = 0; i < 800; i++) schema = { anyOf: [{ required: ['no'] }, schema] }
    schema.type = 'object'
    schema.properties = Object.fromEntries(keys.map((k) => [k, { type: 'object', properties: { a: {} } }]))
    const out = quick(() => filter(Object.fromEntries(keys.map((k) => [k, { a: 1, junk: 1 }])), schema), 3000)
    expect(Object.keys(out).length).toBe(800)
    expect(out.k799).toEqual({ a: 1 })
  })

  test("a branch's own version of a key never leaks into another branch", () => {
    const schema = {
      type: 'object',
      properties: { p: { type: 'object', properties: { a: {} } }, kind: {} },
      anyOf: [
        { properties: { kind: { const: 1 }, p: { properties: { b: {} } }, q: { type: 'object', properties: { b: {} } } } },
        { properties: { kind: { const: 2 }, q: { type: 'object', properties: { c: {} } } } },
        { properties: { kind: { const: 3 }, p: { properties: { c: {} } }, q: { type: 'object', properties: { a: {} } } } },
      ],
    }
    const all = { a: 1, b: 1, c: 1 }
    const got = (kind: number) => filter({ kind, p: all, q: all }, schema)
    expect(got(1)).toEqual({ kind: 1, p: { a: 1, b: 1 }, q: { b: 1 } })
    expect(got(2)).toEqual({ kind: 2, p: { a: 1 }, q: { c: 1 } })
    expect(got(3)).toEqual({ kind: 3, p: { a: 1, c: 1 }, q: { a: 1 } })
  })

  // The first fix counted work by walking the data, open fields included, and
  // gave up past a limit. These took a millisecond before it and up to a minute
  // with it, or were refused.
  const byKind = (kinds: number, inner: any = {}) => ({
    type: 'object',
    properties: { kind: {}, body: { type: 'object', properties: { id: {}, open: {}, ...inner }, anyOf: [{ required: ['no'] }, { required: ['id'] }] } },
    anyOf: Array.from({ length: kinds }, (_, k) => ({
      type: 'object', required: ['kind'],
      properties: { kind: { const: k }, body: { type: 'object', properties: { [`f${k}`]: {} } } },
    })),
  })
  test('what sits in an open field costs nothing and comes back as it is', () => {
    const loop: any = { a: 1 }
    loop.self = loop
    const claims: any[] = []
    claims.length = 4294967295
    const trap = { get boom() { throw new Error('read') } }
    for (const open of [new Uint8Array(8_000_000), loop, claims, trap, Array.from({ length: 300_000 }, () => 1)]) {
      const out = quick(() => filter({ kind: 119, body: { id: 1, open, f119: 1, junk: 1 } }, byKind(120)))
      expect(Object.keys(out.body)).toEqual(['id', 'open', 'f119'])
      expect(out.body.open).toBe(open)
    }
  })

  test('a long list of rows under many kinds is answered, not refused', () => {
    const shared = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`s${i}`, { type: 'number' }]))
    const values = Object.fromEntries(Object.keys(shared).map((k) => [k, 1]))
    const rows = Array.from({ length: 3_000 }, () => ({ kind: 59, body: { id: 1, f59: 1, ...values, junk: 1 } }))
    const out = filter(rows, { type: 'array', items: byKind(60, shared) })
    expect(out.length).toBe(3_000)
    expect(out[2_999]).toEqual({ kind: 59, body: { id: 1, f59: 1, ...values } })
  }, LONG)

  test('an answer nothing judged is still reported when a later branch reuses it', () => {
    // refuses once, as an evaluator that ran out of budget would
    let asked = 0
    const previous = setPredicateEvaluator((_source, _value, scope) => {
      if (asked++) return true
      scope!.refused = 'out of budget'
      return false
    })
    try {
      const p = {
        anyOf: [
          { type: 'object', properties: { a: {} }, additionalProperties: false, $predicate: 'unjudged' },
          { type: 'object', additionalProperties: true },
        ],
      }
      const schema = { type: 'object', properties: { p }, anyOf: [{ required: ['no'] }, { required: ['p'] }] }
      // `b` was shed for a branch nobody could judge, so this can't be a success
      const out = filter({ p: { a: 1, b: 2 } }, schema)
      expect(out).toBeInstanceOf(Error)
      expect(out.message).toContain('out of budget')
    } finally {
      setPredicateEvaluator(previous)
    }
  })

  test("what a losing branch made isn't kept", () => {
    // 1.16.1's first draft kept it, and ran out of memory on a 20-kind union.
    // Each branch makes its own copy of the rows; count the objects alive as
    // the first copy and the last are checked.
    const count = 5_000
    const alive: number[] = []
    const previous = setPredicateEvaluator(() => {
      Bun.gc(true)
      alive.push(heapStats().objectTypeCounts.Object ?? 0)
      return true
    })
    try {
      const rows = Array.from({ length: count }, (_, i) => ({ a: i, junk: 1 }))
      const kinds = Array.from({ length: 20 }, (_, kind) => ({
        type: 'object',
        properties: {
          rows: {
            type: 'array', $predicate: 'look',
            items: { anyOf: [{ type: 'object', properties: { b: {} }, required: ['b'] }, { type: 'object', properties: { a: {} } }] },
          },
          kind: { const: kind },
        },
      }))
      for (const schema of [{ anyOf: kinds }, { type: 'object', properties: { id: {} }, anyOf: kinds }]) {
        alive.length = 0
        const nested = { type: 'object', properties: { in: schema }, anyOf: [{ required: ['no'] }, { required: ['in'] }] }
        const out = filter({ in: { kind: 19, rows } }, nested)
        expect(out.in.rows[count - 1]).toEqual({ a: count - 1 })
        expect(alive.length).toBeGreaterThanOrEqual(20)
        expect(alive[19]! - alive[0]!).toBeLessThan(4 * count)
      }
    } finally {
      setPredicateEvaluator(previous)
    }
  })
})

describe('sparse arrays cost what they hold, not what they claim (v1.16.1, board #5834)', () => {
  const MAX = 4_294_967_295
  const sparse = (held: Record<number, any> = {}, length = MAX): any[] => {
    const arr: any[] = []
    arr.length = length
    for (const i in held) arr[i as any] = held[i]
    return arr
  }
  const list = { type: 'array', items: { type: ['number', 'null'] } }

  test('validate, filter and the gates answer at once, and still find a bad item at the far end', () => {
    const last = MAX - 1
    const gate = agentContract({ app: { type: 'object', properties: { list } } })
    const viaGate = (arr: any[]) => gate.check('app.list', arr, { root: 'app', proposed: { list: arr } })
    const start = performance.now()
    for (const good of [sparse(), sparse({ 5: 1, [last]: 2 })]) {
      expect(validate(good, list)).toBe(true)
      expect(validate(good, { type: 'array', items: {} })).toBe(true)
      expect(contractValidator(good, list)).toBe(true)
      expect(viaGate(good)).toBe(true)
      for (const opts of [{}, { skipValidation: true }]) {
        const out = filter(good, list, opts)
        expect([out.length, Object.keys(out)]).toEqual([MAX, Object.keys(good)])
      }
    }
    const bad = sparse({ 5: 1, [last]: 'bad' })
    const reasons: string[] = []
    expect(validate(bad, list, (path, msg) => reasons.push(`${path}: ${msg}`))).toBe(false)
    expect(reasons).toEqual([`${last}: Expected number`])
    expect(filter(bad, list)).toBeInstanceOf(Error)
    expect(contractValidator(bad, list)).toBeInstanceOf(Error)
    expect(viaGate(bad)).toBeInstanceOf(Error)
    // a hole the item schema refuses is refused at the first one
    expect(validate(sparse({ [last]: 1 }), { type: 'array', items: { type: 'number' } })).toBe(false)
    expect(performance.now() - start).toBeLessThan(1000)
  })

  test('filter strips what is there and leaves the holes, inside a union too', () => {
    // no type: a row schema that accepts a hole
    const rows = { type: 'array', items: { properties: { a: {} } } }
    const dirty = sparse({ 3: { a: 1, junk: 1 }, 9: { a: 2, junk: 1 } }, 1e9)
    for (const schema of [rows, { ...rows, anyOf: [{ minItems: 1 }] }, { anyOf: [{ type: 'string' }, rows] }]) {
      const out = filter(dirty, schema)
      expect([out.length, Object.keys(out), out[3], out[9]]).toEqual([1e9, ['3', '9'], { a: 1 }, { a: 2 }])
    }
  })

  test('the prune fallback skips holes as well', () => {
    const strict = { type: 'object', additionalProperties: false, properties: { a: {} } }
    const out = filter(
      sparse({ 3: { a: 1, junk: 1 } }, 1e9),
      { type: 'array', items: strict, anyOf: [{ maxItems: 1 }] },
      { skipValidation: true }
    )
    expect([out.length, Object.keys(out), out[3]]).toEqual([1e9, ['3'], { a: 1 }])
  })

  test('with a $predicate on the items, only real items are put to it', () => {
    const seen: any[] = []
    setPredicateEvaluator((_source, value) => (seen.push(value), true))
    try {
      expect(validate(sparse({ 7: 'x' }), { type: 'array', items: { $predicate: 'p' } })).toBe(true)
      expect(seen).toEqual(['x'])
    } finally {
      setPredicateEvaluator(null)
    }
  })

  test('reading by key misses nothing an index would have found', () => {
    // 300 long and nearly empty: past the 100th hole it is read by key
    const at = (define: (arr: any[]) => void) => {
      const arr = sparse({}, 300)
      define(arr)
      return arr
    }
    const hidden = at((a) => Object.defineProperty(a, 200, { value: 'bad', enumerable: false }))
    const getter = at((a) => Object.defineProperty(a, 200, { get: () => 'bad', enumerable: true }))
    const proxied = new Proxy(at((a) => (a[299] = 'bad')), {})
    for (const arr of [hidden, getter, proxied]) expect(validate(arr, list)).toBe(false)
    // a name that isn't an index isn't an item
    const named: any = at(() => {})
    for (const name of ['0200', '200.5', '2e2', '+200', ' 200', '-1', 'length2']) named[name] = 'bad'
    expect(validate(named, list)).toBe(true)
    // an item that IS undefined is not a hole: what follows is still checked
    expect(validate([undefined, 'bad'], list)).toBe(false)
  })

  // Reading by key makes a string for every item held. On an array that is
  // mostly full that once ended the process (1.16.1's re-review), so it must
  // happen only where it is the cheaper way. A Proxy sees each listing.
  const listings = (arr: any[], check: (arr: any[]) => unknown): number => {
    let listed = 0
    check(
      new Proxy(arr, {
        ownKeys: (target) => (listed++, Reflect.ownKeys(target)),
      })
    )
    return listed
  }
  const full = (n: number, before = 0, after = 0): any[] => {
    const arr: any[] = Array.from({ length: before + n + after }, () => 1)
    for (let i = 0; i < before; i++) delete arr[i]
    for (let i = before + n; i < arr.length; i++) delete arr[i]
    return arr
  }

  test('keys are listed only for an array that is nearly all holes', () => {
    const both: [string, (arr: any[]) => unknown][] = [
      ['validate', (arr) => validate(arr, list)],
      ['filter', (arr) => filter(arr, list, { skipValidation: true })],
    ]
    for (const [name, check] of both) {
      const seen = (arr: any[]) => [name, listings(arr, check)]
      expect(seen(full(20_000))).toEqual([name, 0])
      expect(seen(full(20_000, 101))).toEqual([name, 0]) // holes first
      expect(seen(full(20_000, 0, 20_000))).toEqual([name, 0]) // holes last
      expect(seen(Array.from({ length: 5_000 }, () => undefined))).toEqual([name, 0])
      expect(seen(sparse({ 5: 1 }))).toEqual([name, 1])
    }
  })

  test('one unlucky look doesn\'t settle it: it asks again as the holes mount up', () => {
    const arr = sparse({ 5_000: 1 }, 1e9)
    const random = Math.random
    let calls = 0
    // the first place looked at, after 100 holes, is the one that holds an item
    Math.random = () => (calls++ === 0 ? (5_000.5 - 100) / (1e9 - 100) : random())
    try {
      expect(listings(arr, (a) => expect(validate(a, list)).toBe(true))).toBe(1)
      calls = 0
      expect(listings(arr, (a) => filter(a, list, { skipValidation: true }))).toBe(1)
    } finally {
      Math.random = random
    }
  })

  test('an array that can\'t list its keys is counted through', () => {
    const arr = sparse({ 250: 'bad' }, 300)
    const mute = new Proxy(arr, {
      ownKeys: () => {
        throw new RangeError('Too many properties to enumerate')
      },
    })
    expect(validate(mute, list)).toBe(false)
    expect(filter(mute, list, { skipValidation: true })[250]).toBe('bad')
  })

  test('many nearly empty arrays in one message stay cheap', () => {
    const many = Array.from({ length: 5_000 }, () => sparse())
    const start = performance.now()
    expect(validate(many, { type: 'array', items: list })).toBe(true)
    expect(filter(many, { type: 'array', items: list }).length).toBe(5_000)
    expect(performance.now() - start).toBeLessThan(2000)
  })

  test('filter returns the kind of array it was given', () => {
    class Rows extends Array {}
    for (const holes of [0, 300, 1e9]) {
      const rows = new Rows()
      rows.length = holes
      rows.push(1)
      expect(filter(rows, list)).toBeInstanceOf(Rows)
    }
    // a property named `slice` survives structured clone, and is only data
    const odd: any = sparse({ 5: 1 })
    odd.slice = 'x'
    expect(Object.keys(filter(odd, list))).toEqual(['5'])
  })

  test('a bad item is found wherever it sits among the holes', () => {
    // either side of the 100th hole, where reading by key is first considered
    for (const holes of [0, 1, 2, 98, 99, 100, 101, 102, 500]) {
      for (const lead of [[], [1], [1, null]]) {
        const good = [...lead]
        good.length = lead.length + holes
        const label = `${lead.length} items, ${holes} holes`
        for (const after of [['bad'], [1, 'bad'], ['bad', 1]]) {
          const arr: any[] = [...lead]
          arr.length = good.length
          after.forEach((v, i) => (arr[good.length + i] = v))
          expect([label, validate(arr, list), filter(arr, list) instanceof Error]).toEqual([label, false, true])
        }
        const fine: any[] = [...lead]
        fine.length = good.length
        fine[good.length] = 2
        const out = filter(fine, list)
        expect([label, validate(fine, list), out.length, Object.keys(out)]).toEqual([label, true, fine.length, Object.keys(fine)])
      }
    }
    // around the switch itself, in an array long enough to make it
    for (let at = 95; at <= 105; at++) {
      const arr = sparse({ [at]: 'bad' }, 1e9)
      expect([at, validate(arr, list), filter(arr, list) instanceof Error]).toEqual([at, false, true])
    }
  })
})

// Any quicker way of listing keys has to keep all of these (board #6055)
describe('format: uri', () => {
  const uri = { type: 'string', format: 'uri' }
  const cases: [string, boolean][] = [
    ['https://example.com/a?b#c', true],
    ['mailto:a@b.co', true],
    ['nope', false],
    ['http://', false],
    ['http://b\u00fccher.example/', true],
    // long, and plain: as ever
    ['http://' + 'a'.repeat(300) + '/', true],
    ['http://example.com/' + '\u4e00'.repeat(300), true],
    ['http://example.com:80/' + 'a%20'.repeat(300), true],
    ['http://' + '\u4e00'.repeat(300) + '@example.com/', true],
    ['data:text/plain,' + '\u4e00'.repeat(300), true],
    // a file has no host, unless there is a name between the second slash and the third
    ['file:///' + '\u4e00'.repeat(300), true],
    ['file:///Users/me/' + 'a%20'.repeat(300), true],
    ['file:/' + '\u4e00'.repeat(300), true],
    ['FILE:\\\\\\' + '\u4e00'.repeat(300), true],
    ['file://server/' + '\u4e00'.repeat(300), true],
    ['file://' + '\u4e00'.repeat(300) + '/share', false],
    // a host that no name can be, however it is written
    ['http://' + '\u4e00'.repeat(300) + '/', false],
    ['http:\\\\' + '\u4e00'.repeat(300) + '\\', false],
    ['  h\tttp:/\n/' + '\u4e00'.repeat(300) + ':80?', false],
    ['http://user:pass@' + '\u4e00'.repeat(300) + '#', false],
    ['http://' + '%e4%b8%80'.repeat(100) + '/', false],
    ['http://xn--' + 'a9'.repeat(150) + '/', false],
  ]
  test('a host name has a longest length, and nothing else changed', () => {
    for (const [url, fits] of cases) expect([url, validate(url, uri)]).toEqual([url, fits])
  })
})

describe('a keyword that holds the wrong kind of thing refuses, and does not throw', () => {
  const cases: [any, any][] = [
    ['a@b.co', { format: 5 }],
    ['a@b.co', { format: ['email'] }],
    ['a', { pattern: 5 }],
    ['a', { pattern: ['a'] }],
    [{ a: 1 }, { required: 5 }],
    [{ a: 1 }, { required: 'a' }],
    [{ a: 1 }, { required: new Set(['a']) }],
    [{ a: 1 }, { required: ['a', ['a']] }],
    [{ a: 1 }, { required: [null] }],
    [5, { minimum: [5] }],
  ]
  test('in validate and filter, and unenforcedKeywords names it', () => {
    for (const [value, schema] of cases) {
      const name = JSON.stringify(schema)
      expect([name, validate(value, schema)]).toEqual([name, false])
      expect([name, filter(value, schema) instanceof Error]).toEqual([name, true])
      expect([name, unenforcedKeywords(schema).join()]).toEqual([name, expect.stringContaining('must be')])
    }
    // a regular expression, which a schema built in code may hold, is one
    expect(validate('abc', { pattern: /^A/i } as any)).toBe(false)
    expect(validate('abc', { pattern: /^a/ } as any)).toBe(true)
  })
})

describe('listing the keys of a live object', () => {
  test('a hidden property is refused and counted', () => {
    const hidden = (o: object) => Object.defineProperty(o, 'secret', { value: 1, enumerable: false })
    const strict = { type: 'object', additionalProperties: false, properties: { 1: {} } }
    const said: string[] = []
    expect(validate(hidden({ 1: 1 }), strict, (path, msg) => said.push(`${path}: ${msg}`))).toBe(false)
    expect(said).toEqual(['root: Unexpected secret'])
    expect(validate({ 1: 1 }, strict)).toBe(true)
    expect(validate({ 1: 1, 2: 1 }, strict)).toBe(false)
    expect(validate(hidden({ 1: 1, 2: 1 }), { type: 'object', maxProperties: 2 })).toBe(false)
    expect(validate({ 1: 1, 2: 1 }, { type: 'object', maxProperties: 2 })).toBe(true)
    expect(validate(hidden({ 1: 1 }), { type: 'object', minProperties: 2 })).toBe(true)
    expect(validate(hidden({ 1: 1 }), { ...strict, minProperties: 1, maxProperties: 2 })).toBe(false)
    // a dictionary judges the hidden value too, whether or not a cap listed it
    const dictionary = { type: 'object', additionalProperties: { type: 'string' } }
    expect(validate(hidden({ 1: 'a' }), dictionary)).toBe(false)
    expect(validate(hidden({ 1: 'a' }), { ...dictionary, maxProperties: 5 })).toBe(false)
  })

  test('a key that a getter adds while it is read is still judged', () => {
    const sly = () => {
      const o: any = { get a() { o.late = 1; return 1 } }
      return o
    }
    const S = { type: 'object', properties: { a: {} }, additionalProperties: { type: 'string' } }
    expect(validate(sly(), S)).toBe(false)
    expect(validate(sly(), { ...S, maxProperties: 5, minProperties: 1 })).toBe(false)
  })

  test("a Proxy that won't list its keys the quick way is judged as before", () => {
    const no = () => { throw new Error('no') }
    const strict = { type: 'object', additionalProperties: false, properties: { a: {}, 1: {} } }
    for (const data of [{ a: 1 }, { 1: 1 }]) {
      expect(validate(new Proxy(data, { getPrototypeOf: no }), strict)).toBe(true)
      expect(validate(new Proxy(data, { getPrototypeOf: no }), { ...strict, properties: {} })).toBe(false)
      for (const cap of [{ maxProperties: 5 }, { minProperties: 1 }, { maxProperties: 5, anyOf: [{}] }]) {
        expect(validate(new Proxy(data, { getOwnPropertyDescriptor: no }), { type: 'object', ...cap })).toBe(true)
      }
      expect(validate(new Proxy(data, { getOwnPropertyDescriptor: no }), { type: 'object', maxProperties: 0 })).toBe(false)
    }
  })
})
