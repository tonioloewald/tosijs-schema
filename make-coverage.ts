// make-coverage.ts — regenerate the machine-measured figures in COVERAGE.md and
// README.md (test/assertion counts, the `bun test --coverage` table, the
// gzipped bundle size) so the drift gate (regenerate + `git diff` must be clean)
// covers them, the way make-context.ts covers llms.txt. Run inside `bun run pack`.
//
// Hand-editing the marker-delimited regions or the targeted lines below is
// pointless: the next `pack` overwrites them from measured output. Fails loud
// (non-zero exit) if a test fails or a target region can't be found, so a
// silent no-op can't let the docs drift again.
import { gzipSync } from 'bun'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const repoDir = import.meta.dir

const run = (cmd: string[]): string => {
  const p = Bun.spawnSync(cmd, { stderr: 'pipe', stdout: 'pipe' })
  // bun test writes its summary + coverage table to stderr
  return p.stderr.toString() + p.stdout.toString()
}

const out = run(['bun', 'test', '--coverage'])

const pass = /(\d+)\s+pass/.exec(out)?.[1]
const fail = /(\d+)\s+fail/.exec(out)?.[1]
const expects = /(\d+)\s+expect\(\) calls/.exec(out)?.[1]
if (!pass || !expects || fail !== '0') {
  console.error(out)
  throw new Error(`make-coverage: tests failed or output unparseable (pass=${pass} fail=${fail} expect=${expects})`)
}

// --- extract the coverage table (header + one separator + data rows), matching
// the committed style: drop bun's top and bottom separator rules. ---
const lines = out.split('\n')
const hi = lines.findIndex((l) => /^File\s+\|\s+% Funcs/.test(l))
if (hi < 0) {
  console.error(out)
  throw new Error('make-coverage: coverage table header not found')
}
const rstrip = (s: string) => s.replace(/\s+$/, '')
const headerLine = lines[hi]
const sepLine = lines[hi + 1]
if (headerLine === undefined || sepLine === undefined) {
  throw new Error('make-coverage: coverage table truncated after header')
}
const tableRows = [rstrip(headerLine), rstrip(sepLine)]
for (let i = hi + 2; i < lines.length; i++) {
  const l = lines[i]
  if (l === undefined || !l.includes('|')) break // end of table
  if (/^\s*-+\|/.test(l)) break // bun's closing separator rule
  tableRows.push(rstrip(l))
}
const table = tableRows.join('\n')

// overall % Lines from the All files row, for the Summary total
const overall = /All files\s+\|\s+[\d.]+\s+\|\s+([\d.]+)/.exec(out)?.[1]
if (!overall) throw new Error('make-coverage: could not read All-files line coverage')

// --- gzipped bundle size (matches `gzip -9`) ---
const idxBytes = await Bun.file('dist/index.js').bytes()
const gzBytes: Record<string, number> = {}
gzBytes.everything = gzipSync(idxBytes, { level: 9 }).length
const gzKb = (gzBytes.everything / 1024).toFixed(1)

// --- PER-IMPORT sizes, measured the way a consumer's bundler would see them.
// Tree-shakeability is a marketed feature, and these four rows were
// hand-maintained: every one drifted 15-20% low and shipped wrong through five
// releases, while the ONE generated row ("everything") stayed correct — which
// made the stale rows look freshly verified. Reviews flagged it twice. Measuring
// them here puts them under the existing drift gate (regenerate, then
// `git status --porcelain` must be empty), so they cannot silently rot again.
const ENTRY_POINTS = ['validate', 's', 'filter', 'diff', 'agentContract'] as const
const perImport: Record<string, string> = {}
{
  const shimDir = mkdtempSync(join(tmpdir(), 'tosijs-schema-size-'))
  try {
    for (const name of ENTRY_POINTS) {
      const shim = join(shimDir, `${name}.ts`)
      // re-export exactly one name from the BUILT bundle: what a bundler shakes
      writeFileSync(shim, `export { ${name} } from ${JSON.stringify(join(repoDir, 'dist/index.js'))}\n`)
      const outFile = join(shimDir, `${name}.js`)
      const built = Bun.spawnSync(
        ['bun', 'build', shim, '--minify', '--target=node', '--outfile', outFile],
        { stdout: 'pipe', stderr: 'pipe' }
      )
      if (built.exitCode !== 0) {
        throw new Error(
          `make-coverage: could not bundle the '${name}' entry point for sizing:\n` +
            built.stderr.toString()
        )
      }
      const bytes = gzipSync(await Bun.file(outFile).bytes(), { level: 9 }).length
      gzBytes[name] = bytes
      perImport[name] = (bytes / 1024).toFixed(1)
    }
  } finally {
    rmSync(shimDir, { recursive: true, force: true })
  }
}

// the /infer subpath is its own bundle with its own budget — measure the
// artifact we actually publish, not a shim through the main entry
gzBytes.infer = gzipSync(await Bun.file('dist/infer.js').bytes(), { level: 9 }).length
const inferKb = (gzBytes.infer / 1024).toFixed(1)

// Stamp the package VERSION, not a wall-clock date — a date would make the
// drift gate (regenerate + `git diff` clean) go dirty the day after release
// with no code change. Version only moves on a bump, exactly like llms.txt.
const version = (await Bun.file('package.json').json()).version

// --- doc/API sync gate (board: "Nothing gates doc/API sync"). Every RUNTIME
// export a consumer can import must be mentioned in the shipped agent docs
// (CONTEXT.md, which becomes dist/context.md) or the README, unless it is
// @internal (then --stripInternal removed its declaration). A stale
// CONTEXT/llms.txt once described a pre-#10 AgentContract and nothing noticed;
// types are left to the .d.ts, which documents them by construction.
{
  const mod = await import(join(repoDir, 'dist/index.js'))
  const decls = readdirSync(join(repoDir, 'dist/src'))
    .filter((f) => f.endsWith('.d.ts'))
    .map((f) => readFileSync(join(repoDir, 'dist/src', f), 'utf8'))
    .join('\n')
  const docs = ['README.md', 'CONTEXT.md'].map((f) => readFileSync(join(repoDir, f), 'utf8')).join('\n')
  const declared = (n: string) =>
    new RegExp(`^export (?:declare )?(?:const|function|class|let|var) ${n}\\b`, 'm').test(decls)
  const undocumented = Object.keys(mod)
    .filter(declared)
    // CODE form only — `name` in backticks, or name( / name. / name< anywhere
    // (incl. fenced examples): a bare word would let prose
    // ("filter the data", "validate it") satisfy the gate for short names
    .filter((n) => !new RegExp(`\`${n}\\b|\\b${n}[(.<]`).test(docs))
  if (undocumented.length) {
    throw new Error(
      `make-coverage: public runtime export(s) not mentioned in README.md or CONTEXT.md: ` +
        `${undocumented.join(', ')} — document them, or mark them @internal`
    )
  }
}

// --- size DELTA against the last release's baseline (practices releasing.md
// "Track bundle size"). The README rows above are rounded to 0.1 kB and only
// show drift if someone reads the diff — 1.12.0 grew ~0.4 kB that way. The
// baseline is RELEASE-scoped, not commit-scoped: `pack` only reads it, so the
// delta accumulates across a release's commits; `--record-sizes` rewrites it
// at release time (after the final pack, before tagging).
{
  const baseFile = 'dist-sizes.json'
  const base = (await Bun.file(baseFile).exists()) ? await Bun.file(baseFile).json() : null
  const rows = Object.entries(gzBytes).map(([name, now]) => {
    const was = base?.gz?.[name]
    const delta = was == null ? '(new)' : `${now - was >= 0 ? '+' : ''}${now - was} B (${((100 * (now - was)) / was).toFixed(1)}%)`
    return `  ${name.padEnd(14)} ${String(now).padStart(6)} B gz   ${delta}`
  })
  console.log(`sizes vs ${base ? `v${base.version} baseline` : 'NO baseline (run with --record-sizes at release)'}:\n${rows.join('\n')}`)
  if (process.argv.includes('--record-sizes')) {
    await Bun.write(baseFile, JSON.stringify({ version, gz: gzBytes }, null, 2) + '\n')
    console.log(`recorded ${baseFile} as the v${version} baseline`)
  }
}

// --- edits ---
const replaceBlock = (text: string, name: string, body: string, file: string): string => {
  const re = new RegExp(`(<!-- ${name}[^>]*-->\\n)[\\s\\S]*?(\\n<!-- /${name} -->)`)
  if (!re.test(text)) throw new Error(`make-coverage: marker <!-- ${name} --> not found in ${file}`)
  return text.replace(re, `$1${body}$2`)
}
const replaceLine = (text: string, re: RegExp, repl: string, file: string, what: string): string => {
  if (!re.test(text)) throw new Error(`make-coverage: could not find ${what} in ${file}`)
  return text.replace(re, repl)
}

const stats = [
  `> **Measured at:** v${version}`,
  '> **Test Framework:** Bun Test',
  `> **Total Tests:** ${pass}`,
  `> **Total Assertions:** ${expects}`,
  '> **Pass Rate:** 100%',
].join('\n')
const fenced = '```\n' + table + '\n```'

let cov = await Bun.file('COVERAGE.md').text()
cov = replaceBlock(cov, 'coverage:stats', stats, 'COVERAGE.md')
cov = replaceBlock(cov, 'coverage:table', fenced, 'COVERAGE.md')
cov = replaceLine(
  cov,
  /(\| \*\*Total\*\* \| \*\*[\d,]+\*\* \| \*\*)\d+(\*\* \| \*\*)[\d.]+(%\*\* \|)/,
  `$1${pass}$2${overall}$3`,
  'COVERAGE.md',
  'Summary Total row',
)
await Bun.write('COVERAGE.md', cov)

let readme = await Bun.file('README.md').text()
readme = replaceBlock(readme, 'coverage:readme', `${fenced}\n\n${pass} tests, ${expects} assertions.`, 'README.md')
for (const name of ENTRY_POINTS) {
  const label = name === 's' ? '`s` \\(builder\\)' : `\`${name}\``
  readme = replaceLine(
    readme,
    new RegExp(`(\\| ${label} \\| [^|]+\\| ~)[\\d.]+( kB \\|)`),
    `$1${perImport[name]}$2`,
    'README.md',
    `per-import size row for ${name}`,
  )
}
readme = replaceLine(
  readme,
  /(\| `inferSchema` \(from `tosijs-schema\/infer`\) \| just inference \| \*\*~)[\d.]+( kB\*\* \|)/,
  `$1${inferKb}$2`,
  'README.md',
  'inferSchema subpath size row',
)
// the prose range + the llms.txt ceiling are derived from the SAME measurements,
// so a doc cannot claim a budget the build does not produce. llms.txt ships in
// the tarball and is NOT otherwise under the drift gate, which is exactly how a
// stale `~1-4.6kB` survived eight releases and two reviews that named the file.
const namedImportKbs = ENTRY_POINTS.map((n) => Number(perImport[n]))
const loKb = Math.min(...namedImportKbs).toFixed(1)
const hiKb = Math.max(...namedImportKbs).toFixed(1)
readme = replaceLine(
  readme,
  /(so it stays ~)[\d.]+( kB even where a bundler)/,
  `$1${inferKb}$2`,
  'README.md',
  'inferSchema subpath size in prose',
)
readme = replaceLine(
  readme,
  /(importing `validate`, `s`, `filter`, `diff` or `agentContract` all land in the same )[\d.]+–[\d.]+( kB range)/,
  `$1${loKb}–${hiKb}$2`,
  'README.md',
  'per-import prose range',
)
readme = replaceLine(
  readme,
  /(\| everything \| the whole library \| ~)[\d.]+( kB \|)/,
  `$1${gzKb}$2`,
  'README.md',
  'tree-shaking "everything" size row',
)
await Bun.write('README.md', readme)

let llms = await Bun.file('llms.txt').text()
llms = replaceLine(
  llms,
  /(shake to ~)[\d.]+–[\d.]+(kB; `tosijs-schema\/infer` is a self-contained ~)[\d.]+(kB subpath)/,
  `$1${loKb}–${hiKb}$2${inferKb}$3`,
  'llms.txt',
  'tree-shaking size sentence',
)
await Bun.write('llms.txt', llms)

// --- size-CLAIM gate, after the writes above so it judges the regenerated
// docs. The README table is generated, but the prose around
// it is not: "~9kB" survived in the README, llms.txt and CLAUDE.md after the
// bundle passed 9.9 kB, and "~6kB" outlived its release by several. Every
// `N kB` figure in the hand-written docs must be what one of OUR measured
// entry points rounds to at the claim's own precision (a range must be the
// per-import min–max), or a competitor figure listed in EXTERNAL_KB. When
// this fails, update the claim — or, for a new competitor figure, list it.
// Limit: it matches by NUMBER, not by which entry a sentence means, so a
// whole-library claim that happens to equal a per-import size (README's
// "~64kB vs ~6kB" passed because agentContract rounds to 6) is not caught.
{
  const EXTERNAL_KB = [14, 64] // Zod and TypeBox bundles in the README comparison
  const kib = (name: string) => gzBytes[name]! / 1024
  const fits = (claim: string, value: number) =>
    claim.includes('.') ? value.toFixed(claim.split('.')[1]!.length) === claim : String(Math.round(value)) === claim
  const ours = Object.keys(gzBytes).map(kib)
  const imports = ENTRY_POINTS.map(kib)
  const stale: string[] = []
  for (const file of ['README.md', 'llms.txt', 'CLAUDE.md', 'CONTEXT.md', 'AGENTS.md']) {
    if (!existsSync(join(repoDir, file))) continue
    readFileSync(join(repoDir, file), 'utf8').split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/(\d+(?:\.\d+)?)(?:\s?[–-]\s?(\d+(?:\.\d+)?))?\s?kB\b/g)) {
        const [text, lo, hi] = m as unknown as [string, string, string | undefined]
        const ok = hi
          ? fits(lo, Math.min(...imports)) && fits(hi, Math.max(...imports))
          : ours.some((v) => fits(lo, v)) || EXTERNAL_KB.includes(Number(lo))
        if (!ok) stale.push(`${file}:${i + 1}: "${text}"`)
      }
    })
  }
  if (stale.length) {
    const now = Object.entries(gzBytes).map(([n, b]) => `${n} ${(b / 1024).toFixed(2)}`).join(', ')
    throw new Error(
      `make-coverage: size claim(s) no longer match the build (kB gz: ${now}):\n  ` +
        stale.join('\n  ') +
        `\nupdate them, or add a competitor figure to EXTERNAL_KB`
    )
  }
}

console.log(`make-coverage: ${pass} tests, ${expects} assertions, ${overall}% lines, index.js ${gzKb} kB gzipped (v${version})`)
