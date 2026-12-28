import { describe, test, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Node takes quadratic time over some objects whose keys are numbers: in a
// native Map (multiples of 65,536, which are ordinary ids) and in
// Object.getOwnPropertyNames (numbers chosen to collide). Bun doesn't, so this
// has to run on a real Node (board #6051, reported by tjs-lang).
const node = Bun.which('node')

// Numbers that share the low 14 bits of V8's integer hash: its steps, undone.
// From tjs-lang's VM tests.
const script = `
const inverse = (m) => { let x = m; for (let i = 0; i < 5; i++) x = Math.imul(x, 2 - Math.imul(m, x)); return x }
const unshift = (h, by) => { let x = h; for (let s = by; s < 32; s += by) x = h ^ (x >>> by); return x }
const colliding = (n) => {
  const out = []
  for (let i = 1; out.length < n; i++) {
    let h = unshift(i << 14, 16)
    h = unshift(Math.imul(h, inverse(2057)), 4)
    h = unshift(Math.imul(h, inverse(5)), 12)
    h = Math.imul(h + 1, inverse(32767))
    if (h > 0) out.push(h)
  }
  return out
}
const N = 40000
const keys = {
  'multiples of 65,536': Array.from({ length: N }, (_, i) => i * 65536),
  'chosen to collide': colliding(N),
}
const object = (names) => Object.fromEntries(names.map((k) => [k, { a: 1, junk: 1 }]))
const strict = { type: 'object', additionalProperties: false, properties: { a: {} } }
const capped = { type: 'object', additionalProperties: {}, maxProperties: 1000 }
const union = { type: 'object', additionalProperties: { type: 'object', properties: { a: {} } }, anyOf: [{ required: ['no'] }, {}] }
const run = {
  strict: (m, o) => m.validate(o, strict),
  capped: (m, o) => m.validate(o, capped),
  'capped, before a union': (m, o) => m.validate(o, { ...capped, anyOf: [{}] }),
  filter: (m, o) => Object.keys(m.filter(o, union, { skipValidation: true })).length,
}
import(process.argv[1]).then((m) => {
  const plain = object(Array.from({ length: N }, (_, i) => 'k' + i))
  const out = []
  for (const kind in keys) for (const name in run) {
    // still slow: with no cap, every hidden property has to be looked for
    if (kind === 'chosen to collide' && name === 'filter') continue
    const o = object(keys[kind])
    const time = (v) => { const t = performance.now(); const answer = run[name](m, v); return { answer, ms: performance.now() - t } }
    time(plain)
    out.push({ kind, name, plain: time(plain), numbers: time(o) })
  }
  console.log(JSON.stringify(out))
})
`

describe('objects whose keys are numbers, on Node', () => {
  test.skipIf(!node)('take about as long as any others', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tosijs-schema-node-'))
    try {
      const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'schema.ts')], outdir: dir, target: 'node', format: 'esm', naming: 'schema.mjs' })
      expect(built.success).toBe(true)
      const ran = Bun.spawnSync([node!, '-e', script, join(dir, 'schema.mjs')])
      expect(ran.stderr.toString()).toBe('')
      const results = JSON.parse(ran.stdout.toString())
      expect(results.length).toBe(7)
      for (const { kind, name, plain, numbers } of results) {
        const answer = name === 'filter' ? 40_000 : false
        expect([kind, name, plain.answer, numbers.answer]).toEqual([kind, name, answer, answer])
        // without the fixes: 1,000 to 6,000 ms, where plain keys take 5 to 50
        expect([kind, name, numbers.ms < plain.ms * 5 + 250]).toEqual([kind, name, true])
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  test('a hidden property is still refused and counted, beside keys that are numbers', async () => {
    const { validate } = await import('./schema')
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
  })
})
