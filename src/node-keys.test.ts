import { describe, test, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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

describe('ids that are multiples of 65,536, on Node', () => {
  test.skipIf(!node)('filter and inferSchema take about as long as for other keys', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tosijs-schema-node-'))
    try {
      const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../index.ts')], outdir: dir, target: 'node', format: 'esm', naming: 'index.mjs' })
      expect(built.success).toBe(true)
      const ran = Bun.spawnSync([node!, '-e', script, join(dir, 'index.mjs')])
      expect(ran.stderr.toString()).toBe('')
      const out = JSON.parse(ran.stdout.toString())
      expect(Object.keys(out)).toEqual(['filter', 'inferSchema', 'enums'])
      for (const { text, ids } of Object.values<any>(out)) {
        expect([text.kept, ids.kept]).toEqual([40_000, 40_000])
        // unfixed, these took about 6,000, 2,000 and 2,000 ms; text keys take 40
        expect(ids.ms).toBeLessThan(text.ms * 5 + 500)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
