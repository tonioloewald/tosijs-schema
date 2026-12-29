// smoke.ts — the "does what you PUBLISH work, from outside?" lane.
//
// Everything else in `pack` looks at the source tree from inside, where the
// bundler and Bun paper over whole categories of defect. This packs the real
// tarball, installs it into a scratch consumer, imports BY PACKAGE NAME (never
// a relative path), typechecks the emitted declarations with skipLibCheck OFF,
// and executes. Four things are visible only here:
//
//   1. the `exports` map (subpaths that resolve, or don't)
//   2. the emitted .d.ts (a bundler never reads them; `tsc --noEmit` on the
//      source doesn't either — see tosijs-ui#61, tosijs#38)
//   3. the tarball's actual contents (the `files` allowlist)
//   4. that the published artifact RUNS, not just builds
//
// Adapted from tosijs-3d-ensemble's proposal in tosijs-ui#61. Deliberately
// dependency-free and ~1 minute; if it grows teeth it should still stay cheap
// enough that nobody is tempted to skip it.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const run = (cmd: string[], cwd: string) => {
  const p = Bun.spawnSync(cmd, { cwd, stderr: 'pipe', stdout: 'pipe' })
  return {
    ok: p.exitCode === 0,
    out: p.stdout.toString() + p.stderr.toString(),
    stdout: p.stdout.toString(),
  }
}

const repo = import.meta.dir
const dir = mkdtempSync(join(tmpdir(), 'tosijs-schema-smoke-'))
let failed = false
const fail = (what: string, detail: string) => {
  failed = true
  console.error(`  ✗ ${what}\n${detail.split('\n').map((l) => '      ' + l).join('\n')}`)
}

try {
  // 1. pack the real tarball, STRAIGHT INTO the scratch dir.
  //    Two things here are deliberate:
  //    - parse STDOUT only. This used to read stdout+stderr concatenated and
  //      take the last line, so any npm notice (deprecation, EBADENGINE, a proxy
  //      warning) would become the "filename" and the gate would die with an
  //      opaque renameSync ENOENT — a release blocked for a reason that isn't
  //      real, which is how gates get muted.
  //    - --pack-destination, so no .tgz is ever written into the repo (it would
  //      dirty the drift gate) and nothing is renamed across filesystems.
  const packed = run(['npm', 'pack', '--silent', '--pack-destination', dir], repo)
  if (!packed.ok) throw new Error(`npm pack failed:\n${packed.out}`)
  const tarball = packed.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.endsWith('.tgz'))
    .pop()
  if (!tarball) {
    throw new Error(`npm pack printed no .tgz filename on stdout:\n${packed.out}`)
  }

  // 2. install it as a consumer would
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'smoke-consumer', type: 'module', dependencies: { 'tosijs-schema': `file:./${tarball}` } })
  )
  const install = run(['bun', 'install'], dir)
  if (!install.ok) throw new Error(`bun install failed:\n${install.out}`)

  // 3. exercise the public surface BY PACKAGE NAME — main entry + the /infer
  //    subpath (its own `exports` target, its own size budget) + a type import,
  //    so a broken exports map or a bad .d.ts is a hard failure here.
  writeFileSync(
    join(dir, 'use.ts'),
    `import { s, validate, filter, agentContract, contractValidator, unenforcedKeywords, isBuilder, BUILDER, ENFORCED_KEYWORDS, type Infer } from 'tosijs-schema'
import { inferSchema } from 'tosijs-schema/infer'

const S = s.object({ a: s.string, n: s.number.min(0) })
type T = Infer<typeof S>
const good: T = { a: 'hi', n: 1 }

const checks: Array<[string, boolean]> = [
  ['validate accepts valid', validate(good, S.schema) === true],
  ['validate rejects invalid', validate({ a: 'hi', n: -1 }, S.schema) === false],
  ['maxProperties enforced in default mode (v1.9.0)', validate({ a: 1, b: 2 }, { maxProperties: 1 }) === false],
  ['filter strips extras', JSON.stringify(filter({ a: 'hi', n: 1, junk: 9 }, S.schema)) === JSON.stringify(good)],
  ['unenforcedKeywords reports a gap', unenforcedKeywords({ allOf: [{ type: 'object' }] }).length === 1],
  ['ENFORCED_KEYWORDS is exported data', ENFORCED_KEYWORDS.has('maxProperties')],
  ['agentContract constructs and gates', agentContract({ 'x': S.schema }).check('x', good, { root: 'x', proposed: { a: 'hi', n: -1 } }) instanceof Error],
  ['infer subpath works', inferSchema({ q: 1 }).type === 'object'],
  // each release's payload, named (habit from the v1.9.1 review): a consumer
  // must be able to reach what the release added, through the package name
  ['1.16.0: validate checks every item', validate(Array.from({ length: 500 }, (_, i) => (i === 3 ? 'x' : i)), { type: 'array', items: { type: 'number' } }) === false],
  ['1.16.0: filter checks every item', filter(Array.from({ length: 500 }, (_, i) => (i === 3 ? 'x' : i)), { type: 'array', items: { type: 'number' } }) instanceof Error],
  ['1.15.0: contractValidator says why', (contractValidator('x', { type: 'number' }) as Error).message === 'root: Expected number'],
  ['1.9.1: affectedRoots + unknownPath refuse', agentContract({ 'x': S.schema }, { unknownPath: 'refuse' }).affectedRoots('x.a').length === 1],
  ['1.12.0: builders are branded', isBuilder(S) && (S as any)[BUILDER] === true],
  ['1.12.0: a stray schema key is refused, not accept-all', validate(42, { type: 'object', required: ['a'], schema: true } as any) === false],
  ['1.12.0: combinators refuse a plain schema', (() => { try { s.array({ type: 'string' } as any); return false } catch { return true } })()],
  ['1.17.0: a budget of steps is spent', validate([1, 2, 3], { type: 'array', items: { type: 'number' } }, { budget: 5 }) === false],
  ['1.17.0: and is enough when it is', validate([1, 2, 3], { type: 'array', items: { type: 'number' } }, { budget: 100 }) === true],
  ['1.17.0: filter takes one too', filter([1, 2, 3], { type: 'array', items: { type: 'number' } }, { budget: 5 }) instanceof Error],
  ['1.13.0: filter honours union siblings', JSON.stringify(filter({ a: 'x', junk: 1 }, { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false, anyOf: [{ required: ['a'] }] })) === '{"a":"x"}'],
]
const bad = checks.filter(([, ok]) => !ok).map(([name]) => name)
// throw rather than process.exit: the consumer fixture is typechecked WITHOUT
// @types/node (a real consumer's tsconfig may lack it), so it must not name
// any node global. A throw still exits non-zero.
if (bad.length) throw new Error('FAILED: ' + bad.join('; '))
console.log('all ' + checks.length + ' runtime assertions passed')
`
  )

  // 4. typecheck the PUBLISHED declarations — skipLibCheck OFF is the point.
  //    Use the REPO'S OWN tsc, by absolute path, never `bunx tsc`: bunx resolves
  //    against the cwd, and the cwd here is a scratch dir, so it silently
  //    downloads whatever TypeScript is newest (measured: 7.0.2 in the scratch
  //    dir vs the repo's pinned 5.9.2). A release gate whose compiler version
  //    drifts underneath it reports failures the repo can't reproduce — the
  //    check's own scope becoming a silent parameter, which is the class this
  //    lane exists to catch. Forward-compat against newer tsc is a separate,
  //    NON-blocking question (checked by hand per release; see the board).
  const tsc = run(
    //    `--target es2020` is our declared consumer baseline, and it must be
    //    explicit: tsc's DEFAULT target is ES5, whose lib has no `ReadonlySet`,
    //    so an unspecified target fails on our own `ENFORCED_KEYWORDS` type for
    //    a consumer nobody actually is. Asserting a baseline we publish is
    //    honest; asserting ES5 would block releases over a hypothetical.
    [join(repo, 'node_modules/.bin/tsc'), '--noEmit', '--strict', '--target', 'es2020', '--module', 'preserve', '--moduleResolution', 'bundler', 'use.ts'],
    dir
  )
  if (!tsc.ok) fail('published .d.ts does not typecheck from outside', tsc.out)
  else console.log('  ✓ published .d.ts typechecks from outside (skipLibCheck off)')

  //    ...and under Node's own ESM resolution (`nodenext`), which is what a
  //    TypeScript Node backend typically runs. It refuses extensionless
  //    relative imports in a `"type": "module"` package's .d.ts, and then the
  //    consumer silently gets NO types ("has no exported member 's'"). Until
  //    1.13.0 the declarations wrote `export * from './src/schema'`; the
  //    `bundler` check above can't see that, because bundler resolution adds
  //    extensions for you.
  const tscNode = run(
    [join(repo, 'node_modules/.bin/tsc'), '--noEmit', '--strict', '--target', 'es2020', '--module', 'nodenext', '--moduleResolution', 'nodenext', 'use.ts'],
    dir
  )
  if (!tscNode.ok) fail('published .d.ts does not resolve under moduleResolution nodenext', tscNode.out)
  else console.log('  ✓ published .d.ts typechecks under moduleResolution nodenext too')

  // 5. DECLARATION EMIT from a consumer that RE-EXPORTS our types.
  //    `--noEmit` above is not this check. A published library must emit its own
  //    .d.ts, and doing so forces TypeScript to NAME the type of every exported
  //    value — so a builder return type we declare but never export makes the
  //    consumer's build fail with TS4023 and they cannot ship at all. Nothing
  //    local catches it: bundlers don't read .d.ts, `bun test` doesn't, and
  //    `tsc --noEmit` (ours AND theirs) passes. That is issue #11, found by a
  //    consumer extracting a library, and it is the same family as tosijs#38.
  //    Every builder shape is re-exported here, because #11 was reported for
  //    `s.object` while `s.string`/`s.number`/`s.array` were equally broken.
  writeFileSync(
    join(dir, 'reexport.ts'),
    `import { s } from 'tosijs-schema'
export const AnObject = s.object({ title: s.string, n: s.number.optional })
export const AString = s.string.min(1)
export const ANumber = s.number.min(0)
export const AnArray = s.array(s.string)
export const ARecord = s.record(s.number)
export const ATuple = s.tuple([s.string, s.number])
export const AUnion = s.union([s.string, s.number])
`
  )
  const dts = run(
    [join(repo, 'node_modules/.bin/tsc'), '--declaration', '--emitDeclarationOnly',
     '--outDir', 'dts-out', '--strict', '--target', 'es2020',
     '--module', 'esnext', '--moduleResolution', 'bundler', 'reexport.ts'],
    dir
  )
  if (!dts.ok) fail('a consumer re-exporting our schemas cannot emit declarations (TS4023 class)', dts.out)
  else console.log('  ✓ a consumer can re-export schemas and emit its own .d.ts')

  // 6. and it must actually RUN
  const exec = run(['bun', 'use.ts'], dir)
  if (!exec.ok) fail('published package does not run', exec.out)
  else console.log(`  ✓ ${exec.out.trim()}`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}

if (failed) {
  console.error('\nsmoke: FAILED — do not publish this tarball')
  process.exit(1)
}
console.log('smoke: OK — the published artifact imports, typechecks and runs')
