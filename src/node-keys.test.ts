import { describe, test, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Node's Map takes quadratic time over some ordinary ids, such as multiples of
// 65,536. Bun's doesn't, so this has to run on a real Node (board #6051,
// reported by tjs-lang).
const node = Bun.which('node')

const script = `
const object = (name) => Object.fromEntries(Array.from({ length: 40000 }, (_, i) => [name(i), { a: 1, junk: 1 }]))
const schema = { type: 'object', additionalProperties: { type: 'object', properties: { a: {} } }, anyOf: [{ required: ['no'] }, {}] }
import(process.argv[1]).then((m) => {
  const time = (data) => {
    const start = performance.now()
    const kept = Object.keys(m.filter(data, schema)).length
    return { kept, ms: performance.now() - start }
  }
  const text = object((i) => 'k' + i)
  time(text)
  console.log(JSON.stringify({ text: time(text), ids: time(object((i) => i * 65536)) }))
})
`

describe('filter beside a union, on Node', () => {
  test.skipIf(!node)('ids that are multiples of 65,536 take about as long as other keys', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tosijs-schema-node-'))
    try {
      const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'schema.ts')], outdir: dir, target: 'node', format: 'esm', naming: 'schema.mjs' })
      expect(built.success).toBe(true)
      const ran = Bun.spawnSync([node!, '-e', script, join(dir, 'schema.mjs')])
      expect(ran.stderr.toString()).toBe('')
      const { text, ids } = JSON.parse(ran.stdout.toString())
      expect([text.kept, ids.kept]).toEqual([40_000, 40_000])
      // 1.16.2 took about 6,000 ms, where text keys take 40
      expect(ids.ms).toBeLessThan(text.ms * 5 + 500)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
