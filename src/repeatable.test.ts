import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentContract, checkExamples, contractValidator, unenforcedKeywords } from './contract'
import { filter, setWarnings, validate } from './schema'
import * as library from '../index'
import { changedAnswers, node, onNode } from './test-helpers'

// What a call answers may depend only on what it is given, never on what the
// process did before. Two fixes in 1.17.0 broke that, both to save time: a cache
// that remembered a failure, and a quicker function whose answer changes on Node
// once it has been called a few thousand times. Every test passed, because each
// asked once.
beforeEach(() => setWarnings(false))
afterEach(() => setWarnings(true))

describe('the same question gets the same answer', () => {
  test('however busy the process has been, and after running out of stack', () => {
    expect(changedAnswers(library, true)).toEqual([])
  }, 60_000)

  test.skipIf(!node)('on Node too', async () => {
    const changed = await onNode(`
      Promise.all([import(process.argv[1]), import(process.argv[2])]).then(([m, { changedAnswers }]) => {
        m.setWarnings(false)
        console.log(JSON.stringify(changedAnswers(m, false).slice(0, 5)))
      })`)
    expect(changed).toEqual([])
  }, 60_000)

  // wherever the stack ends, this is what it does: something that works, throws
  test('a pattern that fails once is not failed for good', () => {
    const real = RegExp.prototype.test
    const Real = globalThis.RegExp
    const once = (schema: any, breaks: () => void, mends: () => void) => {
      breaks()
      let during: boolean
      try {
        during = validate('abc', schema)
      } finally {
        mends()
      }
      expect([during, validate('abc', schema), validate('xyz', schema)]).toEqual([false, true, false])
      expect(filter('abc', schema)).toBe('abc')
    }
    const full = () => { throw new RangeError('Maximum call stack size exceeded') }
    once({ type: 'string', pattern: 'a.c|1' }, () => void (RegExp.prototype.test = full), () => void (RegExp.prototype.test = real))
    const known = { type: 'string', pattern: 'a.c|2' }
    expect(validate('abc', known)).toBe(true)
    once(known, () => void (RegExp.prototype.test = full), () => void (RegExp.prototype.test = real))
    // and while it is compiled. `instanceof` still has to work.
    const Broken: any = function () { full() }
    Broken.prototype = Real.prototype
    once({ type: 'string', pattern: 'a.c|3' }, () => void ((globalThis as any).RegExp = Broken), () => void ((globalThis as any).RegExp = Real))
  })
})

test('a schema that counts below zero leaves nothing behind in checkExamples', () => {
  // no example at the top, since checking one would start afresh
  const good = { type: 'object', properties: { a: { type: 'string', examples: ['a'] } } }
  for (const length of [-1, -1e300, NaN]) {
    const list = new Proxy([{}], { get: (of: any, key) => (key === 'length' ? length : of[key]) })
    for (const schema of [{ anyOf: list }, { type: 'array', items: list }]) {
      try { checkExamples(schema) } catch {}
      expect(checkExamples(good)).toEqual([])
    }
  }
})

// "It threw" is not "it said no". In a `oneOf` the difference matters: 'abc'
// matches both branches of these, so it must be refused, and would be accepted
// if one branch failed for a reason of its own (the third 1.17.0 review).
describe('running out of stack in one branch never makes a oneOf accept', () => {
  const REAL = { test: RegExp.prototype.test, RegExp: globalThis.RegExp, URL: globalThis.URL }
  const mend = () => {
    RegExp.prototype.test = REAL.test
    ;(globalThis as any).RegExp = REAL.RegExp
    ;(globalThis as any).URL = REAL.URL
  }
  afterEach(mend)
  const ERRORS = {
    'a RangeError': () => new RangeError('Maximum call stack size exceeded'),
    "V8's SyntaxError": () => new SyntaxError('Invalid regular expression: /a(b/: Stack overflow'),
    "V8's other one": () => new SyntaxError('Invalid regular expression: /a/: Regular expression too large'),
    "JavaScriptCore's": () => new SyntaxError('Invalid regular expression: too many nested disjunctions'),
    "Firefox's": () => Object.assign(new Error('too much recursion'), { name: 'InternalError' }),
  }
  // does it accept? A throw is not accepting, and nor is an Error
  const accepts = (value: any, schema: any, breaks: () => void) => {
    const gate = agentContract({ a: schema })
    const asks: Record<string, () => boolean> = {
      validate: () => validate(value, schema),
      filter: () => !(filter(value, schema) instanceof Error),
      agentContract: () => gate.check('a', value, { root: 'a', proposed: value }) === true,
      contractValidator: () => contractValidator(value, schema) === true,
    }
    const said: string[] = []
    for (const [name, ask] of Object.entries(asks)) {
      breaks()
      try {
        if (ask()) said.push(name)
      } catch {
        // validate may throw what isn't a pattern's
      } finally {
        mend()
      }
      if (ask()) said.push(`${name}, unbroken`)
    }
    return said
  }
  let unique = 0

  test('in a pattern, as it runs and as it is compiled', () => {
    for (const [name, make] of Object.entries(ERRORS)) {
      for (const at of [1, 2, 3]) {
        const schema = () => ({ oneOf: [{ type: 'string', pattern: `a.c|${unique++}` }, { type: 'string', pattern: `ab.|${unique++}` }] })
        let calls = 0
        expect([name, at, accepts('abc', schema(), () => {
          calls = 0
          RegExp.prototype.test = function (text) {
            // only the schema's own patterns, not what this file or the library uses
            if (/\|\d+$/[Symbol.match](this.source) && ++calls === at) throw make()
            return REAL.test.call(this, text)
          }
        })]).toEqual([name, at, []])
        const Broken: any = function (source: string, flags: string) {
          if (++calls === at) throw make()
          return new REAL.RegExp(source, flags)
        }
        Broken.prototype = REAL.RegExp.prototype
        // a new schema for each question, or nothing would be compiled
        for (const ask of [validate, filter, contractValidator] as any[]) {
          const fresh = schema()
          calls = 0
          ;(globalThis as any).RegExp = Broken
          let said: any = false
          try {
            said = ask('abc', fresh)
          } catch {
          } finally {
            mend()
          }
          expect([name, at, said === false || said instanceof Error]).toEqual([name, at, true])
        }
      }
    }
  })

  test('in a uri, and in a getter', () => {
    for (const [name, make] of Object.entries(ERRORS)) {
      if (name !== 'a RangeError' && name !== "Firefox's") continue // the others are only for patterns
      expect([name, accepts('http://a.b/', { oneOf: [{ type: 'string', format: 'uri' }, { type: 'string', minLength: 1 }] }, () => {
        let calls = 0
        ;(globalThis as any).URL = function (text: string) {
          if (++calls === 1) throw make()
          return new REAL.URL(text)
        }
      })]).toEqual([name, []])
      let breaking = false
      const live = Object.defineProperty({ b: 1 }, 'a', { enumerable: true, get: () => { if (breaking) { breaking = false; throw make() } return 1 } })
      const both = { oneOf: [{ type: 'object', properties: { a: { type: 'number' } } }, { type: 'object', properties: { b: { type: 'number' } } }] }
      expect([name, accepts(live, both, () => void (breaking = true))]).toEqual([name, []])
    }
  })

  test('and filter does not strip against another branch', () => {
    const closed = { type: 'object', properties: { u: { type: 'string', format: 'uri' } }, additionalProperties: false }
    const schema = { anyOf: [closed, { type: 'object' }] }
    const data = { u: 'http://a.b/', secret: 1 }
    ;(globalThis as any).URL = function () { throw ERRORS['a RangeError']() }
    const got = filter(data, schema)
    mend()
    expect(got).toBeInstanceOf(Error)
    expect(filter(data, schema)).toEqual({ u: 'http://a.b/' })
  })

  test('but a pattern that is wrong still only fails its own branch', () => {
    for (const wrong of ['(', 'a**', '[b-a]', '(?<n>a)(?<n>b', 'Stack overflow(', '(too large', '\\']) {
      const alone = { type: 'string', pattern: wrong }
      expect([wrong, validate('a', { anyOf: [alone, { type: 'string' }] }), validate('a', alone)]).toEqual([wrong, true, false])
      expect([wrong, unenforcedKeywords(alone).join()]).toEqual([wrong, 'root.pattern (invalid regex)'])
    }
  })
})

// Everything the library keeps between calls. A new one has to be added here with
// the reason that it can't change an answer.
const KEPT: Record<string, string> = {
  'budget.ts left': 'set by open, put back by close',
  'budget.ts source': 'set by open, put back by close',
  'budget.ts counter': 'set by open, put back by close',
  'budget.ts running': 'set by open, put back by close',
  'budget.ts used': 'set by open, put back by close',
  'budget.ts PATTERNS': 'compiled patterns, never a failure; each call is charged as if it were empty',
  'budget.ts DOUBLE': 'written before it is read, in one function',
  'budget.ts HALVES': 'the same bytes as DOUBLE',
  'schema.ts methods': 's fills in s.string, s.number, s.boolean and s.integer on first use, always the same way',
  'formats.ts rxEmoji': 'one fixed regular expression, made on first use',
  'schema.ts predicateEvaluator': 'the setting of setPredicateEvaluator',
  'schema.ts warningsEnabled': 'the setting of setWarnings, which only prints',
  'schema.ts warnedOneOfCost': 'only prints',
}
// Constant tables: filled in where they are declared, and nothing may change them
const TABLES = new Set([
  'budget.ts FIXED', 'formats.ts DAYS_IN_MONTH', 'formats.ts FORMAT_VALIDATORS', 'formats.ts ENFORCED_FORMATS',
  'schema.ts s', 'budget.ts LIMITS', 'schema.ts ENFORCED_KEYWORDS',
  'contract.ts ANNOTATION_KEYWORDS', 'contract.ts KEYWORD_SHAPES', 'contract.ts CONSTRAINT_DOMAINS', 'contract.ts TYPE_DEPENDENT_KEYWORDS',
  'infer.ts ENUM_DEFAULTS', 'infer.ts SNIFF_FORMATS',
])
const FILES = readdirSync(import.meta.dir).filter((name) => /\.tsx?$/.test(name) && !/\.test\.ts$|^test-helpers\.ts$|^inference\.types\.ts$/.test(name))

// top-level things that can change: any `let`, and a const that is a collection
// or an object. Text, numbers, functions and regular expressions without a memory
// of their own (no g or y flag) can't. A line at the margin that isn't one of the
// forms used here counts as well, whatever it does: two names in one declaration,
// destructuring, a property set on a function, a function called where it stands.
const KNOWN = /^(import\b|export (\*|\{)|(export )?(declare )?(type|interface|function|async function|class)\b|(export )?(let|var|const) \w+\b|[})\]]|[|&*]|\/[/*]|\s|$)/
const kept = (file: string, source: string): string[] => {
  const names: string[] = []
  const lines = source.split('\n')
  lines.forEach((line, i) => {
    if (!KNOWN.test(line) || /^[})\]]+(\)?\(| as \w+\)?\()/.test(line) || /^\s+static\b(?! (async )?\w+[(<])/.test(line)) return void names.push(`${file} ${line}`)
    const [, how, name, rest] = /^(?:export )?(let|var|const) (\w+)(.*)$/.exec(line) ?? []
    if (!name) return
    // what it is set to may start on the next line
    const value = (/(?<![=!<>])=(?![=>])\s*(.*)$/.exec(rest!)?.[1] || lines[i + 1] || '').trim()
    const isFunction = /^(async )?(function\b|\(|<)|^\w+ =>/.test(value) && !/^\(?function\b.*\)\($|\}\)\(.*\)$/.test(value)
    const isPlain = /^(['"`\d-]|(true|false|null)\b|Symbol\b|new Error\()/.test(value) || /^\/.*\/[a-fh-xz]*$/.test(value)
    if (how !== 'const' || (!isFunction && !isPlain) || /,\s*\w+(: [^=(]+)? = /.test(value.replace(/\(.*\)/, ''))) names.push(`${file} ${name}`)
  })
  return names
}

describe('what is kept between calls is written down', () => {
  test('and nothing else is', () => {
    const found = FILES.flatMap((file) => kept(file, readFileSync(join(import.meta.dir, file), 'utf8')))
    expect(found.filter((name) => !(name in KEPT) && !TABLES.has(name))).toEqual([])
    // and nothing here has gone
    expect([...Object.keys(KEPT), ...TABLES].filter((name) => !found.includes(name))).toEqual([])
  })

  test('nothing writes to a constant table', () => {
    const sources = FILES.map((file) => readFileSync(join(import.meta.dir, file), 'utf8')).join('\n')
    for (const table of TABLES) {
      const name = table.split(' ')[1]!
      if (name === 's') continue // too short to look for; a Proxy with no `set`
      expect([name, new RegExp(`\\b${name}(\\.(set|add|delete|clear|push|pop|splice|sort)\\(|\\[[^\\]]+\\] = |\\.\\w+ = )`).test(sources)]).toEqual([name, false])
    }
  })

  test('and this would notice one that is not', () => {
    for (const line of [
      'let last: string | undefined',
      'const CACHE = new Map<string, boolean>()',
      'export const seen: Set<string> = new Set()',
      'const SCRATCH = new Float64Array(1)',
      'const known = {}',
      'const list: any[] = []',
      'const RX = /a/g',
      'const CACHE: Map<string, (v: any) => boolean> =\n  new Map()',
      'const N = 1, CACHE = new Map()',
      'const { cache } = make()',
      'const [cache] = [new Map()]',
      'const f = (() => {\n  const cache = new Map()\n  return (v: any) => cache.get(v)\n})()',
      'const f = (() => { const cache = new Map(); return (v: any) => cache.get(v) })()',
      'matches.cache = new Map()',
      ';(matches as any).cache = new Map()',
      'export class C {\n  static cache = new Map()\n}',
    ]) expect([line, kept('x.ts', line).length]).toEqual([line, 1])
    for (const line of [
      "const NAME = 'x'", 'const N = 5', 'const RX = /^a/i', 'const f = (v: any): boolean => v === 1', 'export const g = async (v: any) => v',
      'const KEY = Symbol.for("x")', '  let inside = 1', 'export function h() {}', 'const E = new Error(TEXT)',
    ]) expect([line, kept('x.ts', line)]).toEqual([line, []])
  })
})
