import { describe, test, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clashing, hostile } from './test-helpers'

// Node's Map and Set take quadratic time over some ordinary ids, such as
// multiples of 65,536. Bun's don't, so this has to run on a real Node (board
// #6051, reported by tjs-lang, and #6061).
const node = Bun.which('node')

const script = `
const object = (name) => Object.fromEntries(Array.from({ length: 40000 }, (_, i) => [name(i), { a: 1, junk: 1 }]))
const schema = { type: 'object', additionalProperties: { type: 'object', properties: { a: {} } }, anyOf: [{ required: ['no'] }, {}] }
import(process.argv[1]).then((m) => {
  const run = {
    filter: (data) => m.filter(data, schema),
    inferSchema: (data) => m.inferSchema(data).properties,
    enums: (data) => (m.inferSchema(Object.keys(data), { enums: true }), data),
  }
  const time = (name, data) => {
    const start = performance.now()
    const kept = Object.keys(run[name](data)).length
    return { kept, ms: performance.now() - start }
  }
  const text = object((i) => 'k' + i)
  const ids = object((i) => i * 65536)
  const out = {}
  for (const name in run) {
    time(name, text)
    out[name] = { text: time(name, text), ids: time(name, ids) }
  }
  console.log(JSON.stringify(out))
})
`

// run a script on Node, given the library's path and the test helpers'; what it printed
const onNode = async (script: string, input = ''): Promise<any> => {
  const dir = mkdtempSync(join(tmpdir(), 'tosijs-schema-node-'))
  try {
    for (const [from, to] of [['../index.ts', 'index.mjs'], ['test-helpers.ts', 'helpers.mjs']] as const) {
      const built = await Bun.build({ entrypoints: [join(import.meta.dir, from)], outdir: dir, target: 'node', format: 'esm', naming: to })
      expect(built.success).toBe(true)
    }
    const ran = Bun.spawnSync([node!, '-e', script, join(dir, 'index.mjs'), join(dir, 'helpers.mjs')], { stdin: Buffer.from(input) })
    expect(ran.stderr.toString()).toBe('')
    return JSON.parse(ran.stdout.toString())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('ids that are multiples of 65,536, on Node', () => {
  test.skipIf(!node)('filter and inferSchema take about as long as for other keys', async () => {
    const out = await onNode(script)
    expect(Object.keys(out)).toEqual(['filter', 'inferSchema', 'enums'])
    for (const { text, ids } of Object.values<any>(out)) {
      expect([text.kept, ids.kept]).toEqual([40_000, 40_000])
      // unfixed, these took about 6,000, 2,000 and 2,000 ms; text keys take 40
      expect(ids.ms).toBeLessThan(text.ms * 5 + 500)
    }
  }, 60_000)
})

// Listing an object's keys is one call, and Node's takes quadratic time when the
// sender chose them. The work budget (v1.17.0) can't stop the first such object,
// but does stop a message full of them (board #6055, #6104).
describe('objects whose number keys were chosen to share a hash, on Node', () => {
  test.skipIf(!node)('a list of them is refused after the first', async () => {
    const one = JSON.stringify(Object.fromEntries(clashing(16_000).map((k) => [k, 1])))
    const { ok, ms, first } = await onNode(`
      const text = require('fs').readFileSync(0, 'utf8')
      import(process.argv[1]).then((m) => {
        const object = { type: 'object', additionalProperties: { type: 'number' } }
        const time = (data, schema) => { const start = performance.now(); const ok = m.validate(data, schema); return { ok, ms: performance.now() - start } }
        const { ms: first } = time(JSON.parse(text), object)
        console.log(JSON.stringify({ first, ...time(Array.from({ length: 40 }, () => JSON.parse(text)), { type: 'array', items: object }) }))
      })`, one)
    expect(ok).toBe(false)
    expect(ms).toBeLessThan(first * 20 + 200) // 40 of them would take 40 times as long
  }, 60_000)
})

// A failing URL or pattern throws, which costs 40 times as much on Node as on
// Bun, and Unicode host names cost Node more too
describe('what budget.test.ts tries on Bun, on Node', () => {
  test.skipIf(!node)('nothing holds the thread', async () => {
    const slow = await onNode(`
      Promise.all([import(process.argv[1]), import(process.argv[2])]).then(([m, { hostile }]) => {
        m.setWarnings(false)
        const slow = []
        let shapes = 0
        for (const [name, make] of Object.entries(hostile)) {
          const [data, schema] = make()
          shapes++
          for (const [how, run] of Object.entries({
            validate: () => m.validate(data, schema, { budget: 2e6 }),
            filter: () => m.filter(data, schema, { budget: 2e6 }),
            'filter without validation': () => m.filter(data, schema, { budget: 2e6, skipValidation: true }),
          })) {
            const start = performance.now()
            try { run() } catch {} // a malformed schema (#5825)
            const ms = performance.now() - start
            if (ms > 1000) slow.push(name + ', ' + how + ': ' + ms.toFixed(0) + ' ms')
          }
        }
        console.log(JSON.stringify({ shapes, slow }))
      })`)
    expect(slow).toEqual({ shapes: Object.keys(hostile).length, slow: [] })
  }, 120_000)
})
