import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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

// Everything the library keeps between calls. A new one has to be added here with
// the reason that it can't change an answer.
const KEPT: Record<string, string> = {
  'budget.ts left': 'set by open, put back by close',
  'budget.ts source': 'set by open, put back by close',
  'budget.ts counter': 'set by open, put back by close',
  'budget.ts running': 'set by open, put back by close',
  'budget.ts patternsHeld': 'only decides when PATTERNS is emptied',
  'budget.ts PATTERNS': 'compiled patterns, which only save compiling them again; never a failure',
  'budget.ts DOUBLE': 'written before it is read, in one function',
  'budget.ts HALVES': 'the same bytes as DOUBLE',
  'formats.ts rxEmoji': 'one fixed regular expression, made on first use',
  'schema.ts predicateEvaluator': 'the setting of setPredicateEvaluator',
  'schema.ts warningsEnabled': 'the setting of setWarnings, which only prints',
  'schema.ts warnedOneOfCost': 'only prints',
}
// Constant tables: filled in where they are declared, and nothing may change them
const TABLES = new Set([
  'budget.ts FIXED', 'formats.ts DAYS_IN_MONTH', 'formats.ts FORMAT_VALIDATORS', 'formats.ts ENFORCED_FORMATS',
  'schema.ts methods', 'schema.ts s', 'schema.ts ENFORCED_KEYWORDS',
  'contract.ts ANNOTATION_KEYWORDS', 'contract.ts KEYWORD_SHAPES', 'contract.ts CONSTRAINT_DOMAINS', 'contract.ts TYPE_DEPENDENT_KEYWORDS',
  'infer.ts ENUM_DEFAULTS', 'infer.ts SNIFF_FORMATS',
])
const FILES = ['schema.ts', 'budget.ts', 'sparse.ts', 'contract.ts', 'formats.ts', 'infer.ts', 'monad.ts']

// top-level things that can change: any `let`, and a const that is a collection
// or an object. Text, numbers, functions and regular expressions without a memory
// of their own (no g or y flag) can't.
const kept = (file: string, source: string): string[] => {
  const names: string[] = []
  const lines = source.split('\n')
  lines.forEach((line, i) => {
    const [, how, name, rest] = /^(?:export )?(let|var|const) (\w+)(.*)$/.exec(line) ?? []
    if (!name) return
    // what it is set to may start on the next line
    const value = (/(?<![=!<>])=(?![=>])\s*(.*)$/.exec(rest!)?.[1] || lines[i + 1] || '').trim()
    const isFunction = /^(async )?(function\b|\(|<)|^\w+ =>/.test(value)
    const isPlain = /^(['"`\d-]|(true|false|null)\b|Symbol\b|new Error\()/.test(value) || /^\/.*\/[a-fh-xz]*$/.test(value)
    if (how !== 'const' || (!isFunction && !isPlain)) names.push(`${file} ${name}`)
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
    ]) expect(kept('x.ts', line)).toHaveLength(1)
    for (const line of [
      "const NAME = 'x'", 'const N = 5', 'const RX = /^a/i', 'const f = (v: any): boolean => v === 1', 'export const g = async (v: any) => v',
      'const KEY = Symbol.for("x")', '  let inside = 1', 'export function h() {}', 'const E = new Error(TEXT)',
    ]) expect([line, kept('x.ts', line)]).toEqual([line, []])
  })
})
