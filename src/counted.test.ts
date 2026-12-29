import { describe, test, expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The work budget (v1.17.0) only holds if every loop is counted, and the cost
// tests in budget.test.ts can't show a loop nobody thought of. So this reads the
// source. Everything here that takes longer for a longer input needs a comment
// on its line, or right above it, that says why it is safe:
//   counted: where its steps go to `work`
//   free:    why its length is not up to the sender
// The comment isn't checked. It is there so that you stop and think: is the work
// charged BEFORE it is done, for the whole length, in the units it really costs?
// (formats.ts is tried on long strings instead, at the end of budget.test.ts.)
const FILES = ['schema.ts', 'budget.ts', 'sparse.ts', 'contract.ts']

// Declarations that never see a stranger's data or schema, or are counted as one
const OUTSIDE: Record<string, string[]> = {
  'schema.ts': [
    'create', 'methods', 's', 'isArray', 'assertBuilder', 'diff', // building a schema, comparing two of your own
    'ENFORCED_KEYWORDS',
  ],
  'contract.ts': [
    'agentContract', 'checkExamples', 'subschemas', 'parsePath', // building a gate, its paths, linting your own examples
    'KEYWORD_SHAPES', // findUnenforced charges for the lists these read
    'CONSTRAINT_DOMAINS', 'TYPE_DEPENDENT_KEYWORDS', 'ANNOTATION_KEYWORDS',
  ],
}

const LONGER_FOR_LONGER: [string, RegExp][] = [
  ['a loop', /(?<!\.)\b(for|while|do)\b\s*[({]/],
  ['a list of keys', /\b(Object\.(keys|values|entries|fromEntries|assign|getOwnPropertyNames|getOwnPropertyDescriptors)|Reflect\.ownKeys)\b/],
  ['a method that reads it all', /\.(map|filter|forEach|some|every|find|findIndex|findLast|includes|indexOf|lastIndexOf|join|flat|flatMap|reduce|sort|toSorted|slice|splice|concat|fill|reverse|replace|replaceAll|split|match|matchAll|normalize|trim|test|exec|repeat|padStart|toLowerCase|toUpperCase)\(/],
  ['a copy', /[{[,(]\s*\.\.\.\w|\b(structuredClone|JSON\.(stringify|parse)|Array\.from|new (RegExp|URL|Set|Map)\((?!\)))/],
  // JSON can put a list where a number belongs, and comparing writes it out as text
  ['a comparison with what the schema holds', /([<>]=?|[%*/-])\s*(s|schema)\.\w+(?!\w*\()|\b(s|schema)\.(?!type\b)\w+\s*([<>]=?|[%*/])/],
]
// these charge for what they list, and the walk they feed takes a step for each
const COUNTS_ITSELF = /\bfor \(const \S+ of (keysOf|ownKeys)\(/

const COMMENT = /^\s*(\/\/|\/?\*)/
const isDeclaration = (line: string) => /^(?:export )?(?:async )?(?:const|let|function\*?|class|interface|type) (\w+)/.exec(line)?.[1]

const unexplained = (file: string, source: string): string[] => {
  const lines = source.split('\n')
  const found: string[] = []
  let inside = ''
  for (const [i, line] of lines.entries()) {
    inside = isDeclaration(line) ?? inside
    if (COMMENT.test(line) || OUTSIDE[file]?.includes(inside)) continue
    const code = line.replace(/\s\/\/ .*$/, '').replace(/'(?:[^'\\]|\\.)*'/g, "''")
    if (COUNTS_ITSELF.test(code)) continue
    let note = line.slice(code.length)
    for (let j = i - 1; j >= 0 && COMMENT.test(lines[j]!); j--) note += '\n' + lines[j]
    if (/\b(counted|free): \S/.test(note) || /\b(counted|free): \S/.test(/\s\/\/ .*$/.exec(line)?.[0] ?? '')) continue
    for (const [what, pattern] of LONGER_FOR_LONGER) {
      if (pattern.test(code)) found.push(`${file}:${i + 1} ${what}: ${code.trim()}`)
    }
  }
  return found
}

// functions that call themselves without a step: as deep and as often as the sender likes
const uncountedRecursion = (file: string, source: string): string[] => {
  const lines = source.split('\n')
  const found: string[] = []
  let inside = ''
  for (const [i, line] of lines.entries()) {
    inside = isDeclaration(line) ?? inside
    const [, indent, name] = /^(\s*)(?:export )?(?:const|function\*?) (\w+)(?: = )?\(/.exec(line) ?? []
    if (name === undefined || OUTSIDE[file]?.includes(inside)) continue
    if (/\/\/ (counted|free): \S/.test(lines[i - 1] ?? '')) continue
    // it ends where a line is indented no further, unless that closes its parameters
    const end = lines.findIndex((l, j) => j > i && l !== '' && !COMMENT.test(l) && !/^\s*\)/.test(l) && /^\s*/.exec(l)![0].length <= indent!.length)
    const body = lines.slice(i + 1, end < 0 ? undefined : end).filter((l) => !COMMENT.test(l)).join('\n')
    if (new RegExp(`(?<!\\.)\\b${name}\\(`).test(body) && !/\b(work|keysOf|ownKeys)\(/.test(body)) {
      found.push(`${file}:${i + 1} ${name} calls itself`)
    }
  }
  return found
}

describe('everything that takes longer for a longer input says how it is counted', () => {
  for (const file of FILES) {
    test(file, () => {
      const source = readFileSync(join(import.meta.dir, file), 'utf8')
      expect(unexplained(file, source)).toEqual([])
      expect(uncountedRecursion(file, source)).toEqual([])
    })
  }

  test('and this would notice one that does not', () => {
    for (const line of [
      'for (const k of s.required) if (!hasOwn(v, k)) return false',
      'while (at < list.length) at++',
      'const names = Object.keys(o)',
      'if (types.includes(ty)) return true',
      'const out = { ...rest, ...branch }',
      'const more = [...outer, one]',
      'if (s.minimum !== undefined && v < s.minimum) return false',
      'const rest = v % s.multipleOf',
      'const re = new RegExp(s.pattern)',
      'for (const a of list) one(a) // each of them',
    ]) {
      expect(unexplained('schema.ts', `const check = () => {\n  ${line}\n}`)).toHaveLength(1)
      for (const why of ['counted: above', 'free: two of them']) {
        expect(unexplained('schema.ts', `  // ${why}\n  // and more\n  ${line}`)).toEqual([])
        expect(unexplained('schema.ts', `  ${line.replace(/ \/\/ .*/, '')} // ${why}`)).toEqual([])
      }
      expect(unexplained('schema.ts', `const diff = () => {\n  ${line}\n}`)).toEqual([])
    }
    const deeper = (step: string) => `const walk = (v: any): any => {\n  ${step}\n  return walk(v.next)\n}\n`
    expect(uncountedRecursion('schema.ts', deeper('if (!v) return'))).toEqual(['schema.ts:1 walk calls itself'])
    expect(uncountedRecursion('schema.ts', deeper('work(1)'))).toEqual([])
    // the real functions are seen as calling themselves at all
    const schema = readFileSync(join(import.meta.dir, 'schema.ts'), 'utf8').replace(/\b(work|keysOf|ownKeys)\(/g, 'nothing(')
    const names = uncountedRecursion('schema.ts', schema).map((found) => found.split(' ')[1]!)
    expect(names).toEqual(expect.arrayContaining(['walk', 'filterData', 'pruneForbidden', 'stripSchema', 'size']))
  })
})
