# tosijs-schema

[npm](https://www.npmjs.com/package/tosijs-schema) | [github](https://github.com/tonioloewald/tosijs-schema) | [discord](https://discord.gg/ramJ9rgky5) | [examples](./examples.md)

[![npm](https://badge.fury.io/js/tosijs-schema.svg)](https://www.npmjs.com/package/tosijs-schema)
[![size](https://deno.bundlejs.com/?q=tosijs-schema&badge=)](https://bundlejs.com/?q=tosijs-schema&badge=)

A **schema-first** validation library. Define schemas, infer TypeScript types, validate efficiently.

## Versioning & stability

**Validation getting *stricter* is a breaking change**, and we treat it as one — even though semver's letter would call it additive. A validator that starts rejecting data it used to accept fails a consumer's next `npm install` with no change on their side, which is indistinguishable from a break from where they sit. So, for this library:

- **Tightening** (enforcing something previously ignored, closing a hole) is called out as **BREAKING** in the [CHANGELOG](./CHANGELOG.md) with a migration note, and lands in a release the changelog marks as breaking. This project carries breaking changes in **minor** bumps (it is past 1.0 but still fast-moving); the changelog is the source of truth for what broke, not the version letter.
- **Loosening** (accepting more, a new opt-in) and **new API** are **patches by default** — a new export or a small additive feature does not earn a minor just for being technically additive. A **minor** is a *coherent body* of work landing together (what the patches were building toward), or a breaking change.
- **Adding a required member to an exported interface a consumer might implement** (e.g. `AgentContract`) is **breaking** for implementers, whose code stops compiling, even though callers only gain an API. Such members ship optional first, or in a breaking release. (1.9.1 added a required `AgentContract.affectedRoots` in a patch, which is the case that taught this.)
- We **deprecate before we remove**, and keep a migration table in the CHANGELOG — which ships in the npm tarball, so it's reachable from what you installed.

**Why we break toward correctness rather than hold compatibility:** a schema validator that accepts data the spec rejects — or that leaves a declared constraint unenforced — is wrong in a way that quietly corrupts everything downstream (schemas that don't travel, gates that don't gate). We'd rather refuse that data loudly, in a documented release, than carry the incorrectness forward. The one distinction we hold: a **fail-open** fix (the old behavior was a hole) is never softened with a "legacy-loose" option — that would just be an opt-in to the bug; a **spec-conformance** tightening is the kind we'd consider a flag for if there were ever demand.

Pin an exact version (or use a lockfile) if you cannot absorb a validation change on install. Each breaking release has an "Upgrading" section below and a changelog entry naming exactly what changed.

## Upgrading

### To 1.16.0 (from 1.15.x) — `validate` and `filter` check every item by default

Until now an array or dictionary of 194 or more items was *sampled* unless you passed `{ strict: true }`, so one bad item in a long list usually passed. Now everything is checked unless you ask for a sample. `agentContract` always worked this way.

| Call | ≤ 1.15.0 | 1.16.0 |
| --- | --- | --- |
| `validate(data, schema)`, `filter(data, schema)`, `User.validate(data)`, 194+ items | sampled | **every item** |
| the same with an `onError` callback, or options without `strict` | sampled | **every item** |
| `{ strict: true }` | every item | unchanged |
| `{ strict: false }` | sampled | unchanged |
| `{ strict: 0 }`, `{ strict: null }`, `{ strict: '' }` (from a parsed config, say) | sampled | **every item** |

**What you may see:** data that passed before can fail, because a bad item was never looked at; and `validate` on a large collection now takes time proportional to its size. Expect roughly 0.1–0.4 ms per 1,000 small objects, depending on the runtime and how warm it is, and about 0.8 ms per 1,000 for `filter`, which has always copied everything. Anything you attach to an item runs once per item: a `$predicate` on the items of a 100,000-item list was called 98 times and is now called 100,000 times. Collections of 193 items or fewer behave exactly as before.

`filter` can also *keep* keys it used to drop. On a list of 194 or more rows inside an `anyOf`/`oneOf`, it could pick a branch from a sample of the rows, then strip every row to that branch. It now looks at all of them.

**Migration:** nothing, for most code. Where you want the old speed on large data you already trust, say so: `validate(data, schema, { strict: false })`. For data you don't trust, put `maxItems` or `maxProperties` in the schema to cap the work. You can drop `{ strict: true }`, or keep it for older versions: on 1.5.0–1.15.x it gives you this behavior. On anything older, upgrade, because `strict` was ignored before 1.2.0 and didn't reach inside unions until 1.5.0.

**If two copies of this library are installed,** the default belongs to the copy that does the checking. `User.validate(data)` runs the copy that built `User`, so a schema built by an older one still samples; `validate(data, User)` from 1.16.0 checks every item whoever built it.

### To 1.15.0 (from 1.14.x) — `date-time` reads the offset; three small tightenings

**`date-time`.** `format: 'date-time'` (`s.datetime`) ignored the UTC offset it matched. It is now part of the check ([#13](https://github.com/tonioloewald/tosijs-schema/issues/13)):

| Value under `format: 'date-time'` | ≤ 1.14.0 | 1.15.0 |
| --- | --- | --- |
| `2020-01-01T10:00:00+24:00` (offset hour over 23) | pass | **fail** |
| `1990-12-31T10:00:00+10:60` (offset minute over 59) | pass | **fail** |
| `1998-12-31T23:59:60-08:00` (a leap second at 07:59 UTC) | pass | **fail** |
| `1998-12-31T15:59:60-08:00` (a leap second at 23:59 UTC) | fail | **pass** |

This affects almost nobody: no real time zone has such an offset, and no real leap second falls outside 23:59 UTC. A value that now fails is malformed, so correct it at its source. `inferSchema(…, { formats: true })` uses the same check, so a column holding one is no longer labelled `date-time`.

**The rest.** Each of these used to accept something it shouldn't:

| Case | ≤ 1.14.0 | 1.15.0 | If you hit it |
| --- | --- | --- | --- |
| `undefined` against `{ enum: ['a'] }` with no `type` | pass | **fail** | list `undefined`, or leave the key out |
| a `$predicate` evaluator that answers something truthy but not `true` (a Promise, say) | pass | **fail** | return `true`; an `async` evaluator never worked |
| a schema in `agentContract` whose keyword is switched off by its value: `type: []`, `multipleOf: 0`, `$predicate: ''`, a `NaN` bound, a keyword set to `undefined` | constructs | **throws**, naming it | fix the value, or remove the keyword |

Two changes you may notice without anything breaking. A `$predicate` now runs last, after the rest of its node, so a value that fails both reports the structural reason. And `agentContract` accepts `{ enum: [...] }` without a `type`, which it used to refuse.

New: [`contractValidator`](#one-value-one-schema-contractvalidator), and a [scope](#predicate-computed-checks) that lets a `$predicate` evaluator say it did not judge a value. The licence is now [Apache-2.0](#licence); earlier versions remain MIT.

### To 1.14.0 (from 1.13.x) — `filter` drops forbidden keys; `agentContract` parses paths

Where `filter` can't fit the data to any `anyOf`/`oneOf` branch, it used to hand the data back with every key intact. With `skipValidation` that was the result you got, so a key that an `additionalProperties: false` beside the union forbids (`isAdmin`, say) came straight through. It now drops the keys that a schema beside the union forbids outright, including inside nested `properties` and `items`, and leaves everything else alone. Such a key can never validate, so no valid data is lost. `validate` is unchanged.

| Case | ≤ 1.13.x | 1.14.0 |
| --- | --- | --- |
| `skipValidation`, no union branch fits, a key the union's siblings forbid | key **kept** | key **dropped** |
| both `anyOf` and `oneOf` meet in one merge (an `anyOf` beside a `oneOf` whose branch has its own `anyOf`), data valid except for a forbidden key | **`Error`** | key dropped, data returned |

**Migration:** if you read a forbidden key out of a `skipValidation` result, read it from the input instead; `filter` was never meant to return it. The second row is a loosening and needs nothing.

`agentContract` now places writes with a path tokenizer instead of a string-prefix test ([the grammar](#agent-contracts)):

| Case | ≤ 1.13.x | 1.14.0 |
| --- | --- | --- |
| a respelled root: `app["billing"].rate`, `["app"].billing`, root `app.billing` | **uncontracted**, so `check()` passed it unvalidated | contracted (refused without a proposal for `app.billing`) |
| a selector where a root segment goes: `app[=billing].rate` | uncontracted | touches every root it might reach |
| a malformed path: `a..b`, `a[`, `a[x]`, `a[0]b` | judged by prefix, usually uncontracted | `check()` → `Error` whatever `unknownPath` says; `affectedRoots()` throws `SyntaxError` |
| a root outside the grammar: `''`, `list[0]`, `list.0`, `list[id=5]`, `/app/order`, `' app'` | constructed | **throws** at construction |

**Migration:** contract the containing array rather than an element (`'app.list'`, not `'app.list[0]'`). Spell roots as dotted names. If an agent can send a malformed path, it now gets a refusal, which is what it should have got. If you build proposals with your own prefix test (as tosijs does), a respelled path now arrives without one and is refused; build them from `affectedRoots(path)` to get it accepted.

### To 1.13.0 (from 1.12.x) — `filter` and unions

`filter` now applies the keywords beside an `anyOf`/`oneOf`, as `validate` always has, so data it used to refuse or strip wrongly now filters correctly. That changes its output in two narrow ways when a schema has a union. `validate` is unchanged.

| Case | ≤ 1.12.x | 1.13.0 |
| --- | --- | --- |
| a union beside `properties`, `additionalProperties` unset, data with an undeclared key | key kept | key **stripped**, the same as for an object without a union |
| both `anyOf` and `oneOf`, invalid data, a key only the `oneOf` branch declares | key silently dropped, data returned | **`Error`**, as `oneOf`-only schemas already did |

**Migration:** to keep undeclared keys, declare them or set `additionalProperties: true` (`.open`). For the second row, handle the `Error`, since the old result had silently dropped a field.

Also new: types resolve under `moduleResolution: "nodenext"`. Before this release a TypeScript Node project got no types at all.

### To 1.12.0 (from 1.11.x) — no more guessing what `validate` was handed

`validate`, `filter` and `M.func` take a builder **or** a plain schema. Until now any object with a `schema` key was treated as a wrapper and replaced by that key's value, so a plain schema carrying a stray `schema` key (usually a `$schema` typo) validated **everything**. Builders are now branded, so detection is a fact, and a non-builder object with a `schema` key is **refused** as ambiguous instead of guessed at.

| Second argument | ≤ 1.11.0 | 1.12.0 |
| --- | --- | --- |
| a builder (`s.object(…)`) or a plain schema | validates | unchanged |
| `{ type:'object', required:['a'], schema:true }` (stray key) | **accept-all** | refused |
| a wrapper, e.g. `{ name, strict, schema }` (the OpenAI `json_schema` envelope) | unwrapped to `schema` | refused |
| `s.array({ type: 'string' })` (plain schema into a combinator) | built an array with **no `items`** (any elements pass) | throws, naming the argument |

Refused means `validate` returns `false` (with an `onError` reason naming the problem), `filter` returns an `Error`, and `M.func` throws when you construct it — never a silent pass. The refusal applies only to the argument you pass; inside a schema tree a `schema` key is an ordinary unknown keyword and is ignored (as are all unknown keywords — `unenforcedKeywords()` lists them).

**Migration:** pass the schema itself — `validate(data, envelope.schema)` rather than `validate(data, envelope)`. For a stray key, delete it. For a combinator, pass a builder (`s.string`, not `{ type: 'string' }`) — `s.array`, `s.object`, `s.record`, `s.tuple` and `s.union` now throw a `TypeError` naming the offending property or index. TypeScript callers can't hit this; JS, `as any` and deserialized config could. Builders from another installed copy of tosijs-schema still work (the brand is a `Symbol.for` registry symbol, and pre-brand builders are recognised by their `validate` method).

### To 1.11.0 (from 1.10.x) — the fail-open sweep

Four earlier releases each closed one member of this class as it was reported. This closes the rest together, so the migration is one read instead of four.

| Case | ≤ 1.10.2 | 1.11.0 |
| --- | --- | --- |
| a **non-enumerable** own property vs `additionalProperties: false` | passes as though absent | **fails** |
| a non-enumerable property under `additionalProperties: <schema>` | never validated | **validated** |
| a non-enumerable property vs `min`/`maxProperties` | uncounted | **counted** |

**Who this affects:** almost nobody validating JSON — `JSON.parse` cannot produce a non-enumerable property. It affects code validating **live JS objects**, which is what `agentContract` receives. The old behavior was that *no check happened*, so a new failure is a check that finally ran.

**Migration:** for `Unexpected <key>`, strip the hidden property (`filter()` already drops them), declare it, or use `.open`.


On cost: the enumeration change measured **10–20% faster** than the `for..in` + per-key `hasOwnProperty` loop it replaced (a 1000-key object under `additionalProperties`). One trade-off is real, though: `maxProperties` no longer short-circuits at `max + 1`, because a correct count has to include keys `for..in` skips — so a huge object with a small declared ceiling now enumerates once instead of stopping early.

### To 1.10.0 (from 1.9.x) — one `agentContract` fail-open closed

**Only affects `agentContract` construction.** `validate`, `filter` and `inferSchema` are unchanged.

| Case | ≤ 1.9.0 | 1.10.0 |
| --- | --- | --- |
| a gate schema carrying a stray `schema` key | constructs — and becomes an **accept-all gate** | **throws** at construction |
| `{ strict: 0 }` / `{ strict: '' }` (e.g. from a parsed config) | silently builds a **sampling** gate | **throws** |

**Migration:** if construction throws naming `root.schema`, remove that key — it was never enforced. If it throws on `strict`, pass a real boolean.

Also new (additive, from [#10](https://github.com/tonioloewald/tosijs-schema/issues/10)): `affectedRoots(path)` to ask which contracted roots a write touches, and `{ unknownPath: 'refuse' }` to make the fail-closed posture explicit — see [Agent Contracts](#agent-contracts).

### To 1.9.0 (from 1.8.x) — closes a fail-open; `maxProperties` newly enforced

`validate` now enforces **`maxProperties`** in its default (non-strict) path, which it previously *ignored* — a strict-only "ghost constraint" ([#9](https://github.com/tonioloewald/tosijs-schema/issues/9)). This is a validation tightening, so it's breaking:

| Schema | ≤ 1.8.1 (default `validate`) | 1.9.0 |
| --- | --- | --- |
| `{ maxProperties: 1 }` on `{ a: 1, b: 2 }` | pass (ignored) | **fail** (too many props) |

Only affects schemas that declare `maxProperties`. The check short-circuits at `max + 1`, so it's O(min(N, max+1)) — cheap for normal ceilings, and objects without the keyword are untouched. `{ strict: true }` and `agentContract` already enforced it, so anything gated through them is unchanged. **`filter()` shares this enforcement** — it re-validates its stripped result, so filtering an over-ceiling object against a `maxProperties` schema now returns an `Error` where 1.8.x returned the (still-over-ceiling) data (`filter` strips unknown keys, not surplus dictionary entries). If a schema was leaning on the old skip, drop the `maxProperties` keyword or raise the ceiling. Everything else is additive.

### To 1.8.0 (from 1.7.x) — closes a fail-open; two keywords newly enforced

`validate` now enforces **`oneOf`** and **`exclusiveMinimum`/`exclusiveMaximum`**, which it previously *ignored* (returning `true` for values they forbid — [#8](https://github.com/tonioloewald/tosijs-schema/issues/8)). This is a validation tightening, so it's breaking:

| Schema | ≤ 1.7.0 | 1.8.0 |
| --- | --- | --- |
| `{ oneOf: [{type:'string'}] }` on `42` | pass (ignored) | **fail** (matches no branch) |
| `{ exclusiveMinimum: 0 }` on `0` | pass (ignored) | **fail** |
| a value matching **two** `oneOf` branches | pass | **fail** (oneOf = exactly one) |

If you were relying on `oneOf` being a no-op, note it now has real exactly-one-match semantics (a value matching two branches is rejected — prefer `anyOf` for discriminated unions). New in this release: `unenforcedKeywords(schema)` to detect keywords still outside the enforced set, and `setWarnings(false)` to silence the `oneOf` cost warning. Everything else is additive.

### To 1.7.0 (from 1.6.x) — one BREAKING validation change

`format: 'date-time'` now enforces **RFC 3339** instead of `Date.parse`. Strings that aren't valid RFC 3339 date-times now fail — they were accepted before but a conforming validator (Ajv, etc.) always rejected them, so schemas carrying them never travelled.

| Value under `format: 'date-time'` | ≤ 1.6.1 | 1.7.0 | Fix |
| --- | --- | --- | --- |
| `2020-01-01T10:00:00Z` | pass | pass | — |
| `2020-01-01` (date only) | pass | **fail** | use the new `s.date` (`format: 'date'`) |
| `2020-01-01 10:00:00` (space) | pass | **fail** | make it a `T`: `2020-01-01T10:00:00Z` |
| `Jan 1 2020` | pass | **fail** | normalise to RFC 3339, or drop `format` |

Also new: **`format: 'date'`** (RFC 3339 full-date) is now enforced — previously it was an ignored annotation, so a non-date string with `format: 'date'` now fails. And `inferSchema(…, { formats: true })` labels date-only columns `date` (not the invalid `date-time` 1.6.x emitted). Everything else is additive.

### To 1.6.0 (from 1.5.x)

Additive — nothing that validated before is rejected now. New: [`inferSchema`](#infer-a-schema-from-data), open objects (`.open`), and multi-type `type` arrays now validate as unions. Optional-but-recommended: if you `inferSchema`, note its output now carries `$inferred: true` at the root (pass `{ marker: false }` to omit).

### To 1.5.0 (from 1.4.x) — BREAKING

**1.5.0 makes `validate` enforce what your schemas already declared.** Several fail-open validator bugs were fixed, and data that previously slipped through is now refused:

| Before (≤ 1.4.0) | 1.5.0+ | If you relied on the old behavior |
| --- | --- | --- |
| `additionalProperties: false` ignored — extra keys passed | extra keys rejected (incl. `constructor`, `__proto__`) | model open objects with **`.open`** or `s.record(s.any)`; or strip extras with `filter()` first |
| `minItems`/`maxItems` ignored without an `items` schema | enforced | intended, no action |
| `strict` didn't reach into `anyOf` branches | it does | intended, no action |

This shipped as a minor (see policy above), which broke consumers whose schemas were *accidentally* open (they had no way to spell an intentionally-open object until `.open` in 1.6.0 — that gap is why it bit hard). If you can't adopt yet, pin `1.4.0`; note that pinning retains a known validation bypass, so treat it as a short migration window.

## Why Not Zod?

### Schema-First vs TypeScript-First

**Zod's premise**: TypeScript is the source of truth → derive validation → convert to JSON Schema when needed

**Schema-first premise**: The schema IS the source of truth → derive both types AND validation

If your data crosses any boundary—API, LLM, database, another language, documentation—you need a schema. If you need a schema anyway, why isn't that the source of truth?

```
Zod:           TypeScript → Zod → zod-to-json-schema → OpenAPI/LLMs
tosijs-schema: JSON Schema → Types + Validation (single source of truth)
```

**JSON Schema is a universal standard.** The same schema that validates data in your TypeScript app can:
- Generate types for Python, Go, Rust, Java, C# (via codegen tools)
- Define your OpenAPI/Swagger documentation
- Configure LLM structured outputs (OpenAI, Anthropic)
- Be stored in a database and shared across services
- Be understood by any language or tool that speaks JSON Schema

**Schemas are serializable data.** Your types can travel with your data, enabling self-documenting APIs and pipelines. An endpoint can return its own schema. A message queue can include the schema for its payload. A pipeline step can advertise its input/output types. No separate documentation to maintain—the types *are* the documentation.

With Zod or TypeBox, TypeScript is your source of truth—other languages get second-class derived artifacts. With tosijs-schema, JSON Schema is your source of truth and TypeScript is just one of many consumers.

### Cleaner Syntax

```typescript
// tosijs-schema
const User = s.object({
  id: s.integer,
  email: s.email,
  name: s.string.min(1),
  role: s.enum(['admin', 'user']),
})

// Zod
const User = z.object({
  id: z.number().int(),
  email: z.string().email(),
  name: z.string().min(1),
  role: z.enum(['admin', 'user']),
})
```

Formats are first-class citizens (`s.email`) not method chains (`z.string().email()`).

### Lighter Schemas

```typescript
// tosijs-schema: s.email.schema
{ "type": "string", "format": "email" }

// Zod: z.string().email()
ZodString {
  _def: { checks: [...], typeName: 'ZodString', coerce: false },
  spa: [Function], superRefine: [Function], optional: [Function],
  // ... 30+ methods and properties
}
```

| 100 schemas | tosijs-schema | Zod |
|-------------|---------------|-----|
| Memory | ~20KB | ~300-500KB |
| JSON serializable | Yes | No |
| Can send over wire | Yes | No |
| Can store in DB | Yes | No |

### Test Coverage That Actually Covers Your Schemas

tosijs-schema schemas are **data** (JSON). Zod schemas are **code** (class instances).

This matters: our ~97% test coverage covers **every schema you'll ever write** because your schemas are just JSON objects that flow through the same tested validation code.

Zod's test coverage only covers Zod's internals. Your specific Zod schemas—your method chains, your compositions—are untested code. That's on you.

```typescript
// tosijs: this is data, covered by library tests
s.object({ email: s.email, age: s.integer.min(0) })

// Zod: this is code, YOU must test it
z.object({ email: z.string().email(), age: z.number().int().min(0) })
```

### Direct Comparison

| Aspect | tosijs-schema | Zod | TypeBox |
|--------|---------------|-----|---------|
| Philosophy | Schema-first | TypeScript-first | JSON Schema + JIT |
| Output | Native JSON Schema | Proprietary | Native JSON Schema |
| JSON Schema spec | Practical subset | N/A (not JSON Schema) | Draft 2020-12 compliant |
| Syntax | `s.email` | `z.string().email()` | `Type.String({ format: 'email' })` |
| Bundle | ~11kB (or ~1.6kB, `/infer` only) | ~14kB | ~64kB |
| Schema objects | Plain JSON (~200B) | Class instances (~3-5KB) | JSON Schema objects |
| Runtime deps | 0 | 0 | 0 |
| Performance | About as fast as Zod, or a little faster; sampling is opt-in | O(n) | JIT compiled (~32x faster than ours) |
| Runtime schemas | **Yes (direct)** | No | Yes (with preprocessing) |
| Uses `eval` / `new Function()` | No | No | Optional (JIT compiler) |
| Test coverage | ~97% (covers YOUR schemas) | Battle-tested | Battle-tested |
| Ecosystem | Small | Large (tRPC, etc.) | Growing (Fastify, Elysia) |

### Runtime Schema Support

A key architectural difference: **tosijs-schema validates plain JSON schemas directly with zero overhead.**

```typescript
// Receive a schema over the wire, from a database, or from user input
const schemaFromServer = await fetch('/api/schema').then(r => r.json())

// tosijs-schema: works immediately, no preprocessing
validate(data, schemaFromServer) // ✅

// Zod: impossible - schemas must be defined with z.object(), z.string(), etc.

// TypeBox: requires preprocessing to inject Kind symbols, then optional JIT compile
const injected = injectTypeBoxKind(schemaFromServer)  // ~0.2ms overhead
const compiled = TypeCompiler.Compile(injected)        // ~1.0ms overhead
compiled.Check(data)
```

**Runtime schema benchmark (100k items, one cold run, every item checked):**
```
tosijs (direct):     40ms    ← zero preprocessing
TypeBox (interp):    17ms    after 0.3ms of Kind injection
TypeBox (JIT):       1.8ms   after 0.6ms of injection + compile (needs new Function)
Zod:                 not possible
```

tosijs-schema's advantage here is that there is nothing to prepare and no `eval`, not raw speed. (This table used to show 0.2ms for tosijs. That was a sample, set against full checks.)

**A schema from someone you don't trust is input too.** `validate` never runs code from a schema (a `$predicate` runs only if the evaluator you registered agrees to), but two things can still hurt you:

- **`pattern` is a regular expression that runs on your thread.** A hostile one, such as `^(a+)+$`, can take exponential time on a short string, and JavaScript can't interrupt it. Neither the pattern nor the data is sandboxed.
- **A malformed schema (`{ required: 5 }`, `{ anyOf: [null] }`) can make `validate` throw** rather than answer, and deeply nested unions can make `filter` very slow. Nothing is wrongly accepted, but wrap the call, or check the schema with `unenforcedKeywords()` or `agentContract` first; both name malformed keywords.

This matters for:
- **Dynamic systems** where schemas are stored in databases or config
- **Multi-tenant apps** where each tenant defines their own data shapes
- **Schema registries** that serve schemas to multiple services
- **AI/LLM pipelines** where schemas are generated or modified at runtime
- **Plugin systems** where extensions define their own validation rules

### JSON Schema Coverage

tosijs-schema implements a **practical subset** of JSON Schema - the features that cover real-world use cases, not the full specification. This is a deliberate tradeoff: ~11kB bundle (tree-shakeable — see below) vs spec compliance.

**Supported:** `type`, `properties`, `required`, `items`, `enum`, `const`, `anyOf` (unions), `oneOf` (exactly-one), `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`, `minLength`, `maxLength`, `pattern`, `minItems`, `maxItems`, `minProperties`, `maxProperties`, `additionalProperties`, `format` (`email`, `uuid`, `uri`, `ipv4`, `date`, `date-time` — RFC 3339, `emoji`), boolean schemas (`true`/`false`), `$predicate` (with a registered evaluator), `default`, `title`, `description`

**Not supported:** `$ref` / `$defs`, `if` / `then` / `else`, `dependentRequired`, `patternProperties`, `unevaluatedProperties`, `allOf`, `not`, `uniqueItems`, `contains`, `prefixItems`, `propertyNames`, and other advanced keywords.

**Stepping outside the subset is detectable — that's the point.** `validate` silently ignores unsupported keywords (they pass through untouched, like any unknown key), which means a schema using `allOf` or `not` gets a `true` that didn't actually check them. So the enforced set is exported (`ENFORCED_KEYWORDS`), `agentContract` **refuses** a schema outside it at construction (a gate must not fail open), and `unenforcedKeywords(schema)` returns the tree-paths a schema uses that `validate` won't enforce — so a consumer can *warn* ("this schema uses `allOf`, which isn't validated") rather than imply a check that never happened. A documented subset is fine; a subset you can't tell you've left is not.

```typescript
import { unenforcedKeywords } from 'tosijs-schema'

unenforcedKeywords({ type: 'object', allOf: [{ type: 'object' }] })
// ['root.allOf']   — validate() ignores it; render a warning next to the field
unenforcedKeywords({ oneOf: [{ type: 'string' }] })
// []               — oneOf IS enforced
```

> **`oneOf` is enforced but expensive.** Unlike `anyOf` (which stops at the first matching branch), `oneOf` must try *every* branch to confirm exactly one matches. It emits a console warning (once per process — the nudge is generic, so it doesn't re-fire per node or per request even when schemas are parsed fresh over the wire) nudging you toward `anyOf` for discriminated unions; silence it with `setWarnings(false)` — note that toggle is process-global (and re-enabling re-arms the one-time warning).

If you need full JSON Schema Draft 2020-12 compliance and `eval` is acceptable in your environment, TypeBox or Ajv are options. If you need the 80% of features that cover 99% of real-world schemas in a tiny, eval-free package, use tosijs-schema.

**A note on `eval` and security:** JSON Schema exists to define safe data contracts for interchange between untrusted parties. Ajv uses `new Function()` to generate validators - executing dynamically constructed code strings. TypeBox's JIT compiler (`TypeCompiler`) also uses `new Function()`, but offers an interpreted mode (`Value.Check()`) that works without eval - albeit ~18x slower than JIT. Ajv offers build-time pre-compilation as a workaround for static schemas. For sandboxed environments, edge functions, or anywhere CSP restricts `unsafe-eval`, tosijs-schema and TypeBox's interpreted mode both work without code generation.

### When to Use Zod

- You need tRPC, react-hook-form, or other Zod ecosystem integrations
- You want transforms/refinements in your schema layer
- Ecosystem momentum matters more than architecture

### When to Use TypeBox

- You need full JSON Schema Draft 2020-12 compliance
- You have a fixed set of schemas known at startup (compile once, validate millions)
- You need maximum validation throughput (high-traffic APIs, real-time pipelines)
- You're building with Fastify or Elysia (native TypeBox support)
- Bundle size isn't a primary concern (~64kB vs ~11kB)
- Note: JIT mode uses `new Function()`, but interpreted mode (`Value.Check()`) works in CSP environments at ~18x slower

### When to Use tosijs-schema

- You need to validate against **dynamic/runtime schemas** (from DB, API, user input)
- You need a **sandboxed environment** where `eval` / `new Function()` is not allowed
- You need JSON Schema output (OpenAPI, LLMs, code generators)
- Bundle size matters (edge functions, serverless cold starts)
- Supply chain security matters (zero dependencies)
- Schemas are data that flows through your system, not static configurations
- You have large collections you already trust, and would rather sample them than check every item (`{ strict: false }`)

## Installation

```bash
npm install tosijs-schema
```

Needs an ES2020 runtime (any current browser, Node 14+, Bun, Deno). The published types use `ReadonlySet`, so a TypeScript consumer needs `lib` ES2015 or later, which every non-ES5 `target` already includes. The release smoke test typechecks a consumer at `target: es2020` with `skipLibCheck` off.

## Quick Start

```typescript
import { s, validate, type Infer } from 'tosijs-schema'

// Define schema
const User = s.object({
  id: s.integer,
  email: s.email,
  role: s.enum(['admin', 'user']),
  tags: s.array(s.string).optional,
})

// Infer TypeScript type
type User = Infer<typeof User>

// Validate
validate(data, User) // returns boolean

// Get the JSON Schema
console.log(User.schema)
// { type: 'object', properties: { ... }, required: [...], additionalProperties: false }
```

## API

### Primitives

```typescript
s.string          s.number          s.integer         s.boolean
s.null            s.undefined       s.any
```

### Formats (First-Class)

```typescript
s.email           s.uuid            s.url             s.ipv4
s.date            s.datetime        s.emoji           s.pattern(/.../)
```

`s.date` (RFC 3339 full-date) and `s.datetime` (RFC 3339 date-time) validate against the same predicates a conforming validator (Ajv) uses, so the schemas travel.

### Complex Types

```typescript
s.object({ key: s.string })     // Object with specific properties (strict — no extra keys)
s.object({ key: s.string }).open // …plus unknown keys (additionalProperties: true)
s.array(s.number)               // Array of numbers
s.record(s.string)              // Record<string, string>
s.tuple([s.string, s.number])   // Fixed-length tuple
s.enum(['a', 'b', 'c'])         // String enum
s.union([s.string, s.number])   // Union type
s.const('literal')              // Literal value
```

`.open` (or `s.object(props, { additionalProperties: true })`) keeps the declared `properties` and `required` but admits unknown keys — reach for it when the shape belongs to a protocol you don't control (e.g. an LLM chat message a provider keeps adding fields to). A runtime schema should reject what's *wrong*, not what's merely *newer than you are*.

### Constraints

```typescript
s.string.min(1).max(100)        // String length
s.number.min(0).max(100)        // Numeric range
s.number.step(0.5)              // Multiple of
s.array(s.string).min(1).max(10) // Array length
s.record(s.number).min(1)       // Min properties
s.string.optional               // Nullable
```

### Metadata

```typescript
s.string
  .title('Username')
  .describe('Unique identifier')
  .default('anonymous')
  .meta({ examples: ['alice', 'bob'] })
```

## Validation

```typescript
validate(data, schema) // boolean
filter(data, schema)   // the stripped data, or an Error
```

Both check every item, so they take time proportional to the size of the data. `maxProperties` and the other counts are always enforced, and `type`, `maxLength`, `maxItems` and `maxProperties` are checked before a node's `anyOf`/`oneOf`, so they cap what its branches have to do.

**Put `maxItems` on arrays you receive by structured clone** (`postMessage`, IndexedDB). A sparse array of length 4 billion is a few bytes there, and if its item schema accepts `undefined`, every index is visited. JSON can't express one.

### Sampling large, trusted data: `{ strict: false }`

```typescript
validate(data, schema, { strict: false })
```

An array or dictionary of up to 193 items is still checked in full. Past that, 97–145 evenly spaced items are checked, always including the first and last. For `validate` on an array that makes the cost constant. A dictionary still has to list its keys, and `filter` still copies everything, so those only get cheaper. **One bad item in a long list will usually pass.** The positions depend only on the length, so anyone who controls the data knows where not to look: never sample request bodies, agent output, or anything else that crosses a trust boundary. Only the literal `false` samples; any other value checks everything. Through 1.15.x sampling was the default.

### Error Handling

```typescript
validate(data, schema, (path, msg) => {
  console.error(`${path}: ${msg}`)
})

// Or with options
validate(data, schema, {
  onError: (path, msg) => console.error(path, msg)
})
```

## Filter

Strip extra properties from data:

```typescript
import { filter } from 'tosijs-schema'

const clean = filter(dirtyData, schema)
// Returns filtered data or Error if validation fails

const clean = filter(dirtyData, schema, { skipValidation: true })
// Skip validation, just filter
```

`skipValidation` makes `filter` best-effort. Where it can't fit the data to a union branch (`anyOf` / `oneOf`), it drops only the keys a schema beside the union forbids (`additionalProperties: false`), leaves the rest of that part unstripped, and nothing tells you. Without `skipValidation`, that same case comes back as an `Error`. Validate the result yourself if it matters.

## Diff

Detect schema changes:

```typescript
import { diff } from 'tosijs-schema'

diff(schemaV1.schema, schemaV2.schema)
// { field: { error: 'Type mismatch: string vs number' } }
// or null if identical
```

## Infer a schema from data

`inferSchema(sample, opts?)` goes the other direction from `Infer<S>` — **data → schema, at runtime**. Point it at a pile of JSON and get a starting schema to refine.

```typescript
import { inferSchema } from 'tosijs-schema'
// tree-shakers can import the ~1.6kB module directly:
// import { inferSchema } from 'tosijs-schema/infer'

inferSchema([{ id: 1, tag: 'a' }, { id: 2 }])
// { type: 'array', items: {
//     type: 'object',
//     properties: { id: { type: 'integer' }, tag: { type: 'string' } },
//     required: ['id'],              // tag absent from row 2 → optional
//     additionalProperties: true } } // OPEN — describes a sample, not a contract
```

Design choices that keep it honest:

- **Unifies across *every* element**, never just `sample[0]` — a key missing from the first row keeps its column. Presence decides `required` (in every element → required; in some → optional). `null` contributes `'null'` to the type union rather than being treated as absent.
- **Structure only.** It never infers `minimum`/`maxLength`/etc. from a sample's observed range — those extremes are not the domain's, and baking them in would reject valid future data.
- **Objects are open** (`additionalProperties: true`): an inferred schema describes a sample, not a contract. Closing it would make `filter(data, schema)` silently strip any field that happened not to appear.
- **Off by default, opt-in when you want them:** `{ formats: true }` sniffs `date-time`/`date`/`email`/`uri`, but only when *every* value matches; `{ enums: true }` proposes `enum` only for genuinely low-cardinality fields (so a 3-row fixture doesn't turn an id column into an enum of three ids); `{ sampleSize, onTruncate }` caps sampling and tells you when it truncated.
- **Deterministic** (stable key order — these schemas get committed and diffed) and **total** on empty/degenerate input (`[]`, `[null, null]`, `undefined` → a minimal schema, never a throw).
- **Marked as observed, not authored.** The root carries `$inferred: true` so a reader (an agent, a form editor, a gate reading `describe()`) can tell "a sample looked like this" from "someone promised this" — the same `{ type: 'integer' }` otherwise. It's a pure annotation (`validate` ignores it, `agentContract` allows it through). Pass `{ marker: false }` for a clean schema to hand-edit; promoting an inferred schema to a declaration means dropping the marker.

Guarantee: `validate(sample, inferSchema(sample))` is always `true` — an inferred schema accepts its own sample.

> The builder also has a legacy `s.infer(value)` — it samples only the first array element and closes objects. Prefer `inferSchema`, which is the corrected, spec-followed version.

## Tree-shaking & bundle size

Import only what you use. The package is `sideEffects: false` and each concern is a separate module, so a modern bundler drops the rest. Measured, minified + gzipped:

| You import | Pulls in | gzipped |
| --- | --- | --- |
| `inferSchema` (from `tosijs-schema/infer`) | just inference | **~1.6 kB** |
| `validate` | the validator | ~4.4 kB |
| `s` (builder) | builder + validator | ~4.2 kB |
| `filter` | validator + filter | ~5.6 kB |
| `diff` | validator + schema diff | ~4.7 kB |
| `agentContract` | validator + contract layer | ~6.8 kB |
| everything | the whole library | ~10.6 kB |

`inferSchema` is also published as a self-contained subpath, `tosijs-schema/infer`, so it stays ~1.6 kB even where a bundler can't tree-shake the pre-bundled main entry. The other pieces share the validator core (one module), so importing `validate`, `s`, `filter`, `diff` or `agentContract` all land in the same 4.2–6.8 kB range — you pay for the core once, not per import. Every figure in the table is **measured at build time** and regenerated by `bun run pack`, so it cannot drift from what you actually get.

## Agent Contracts

`agentContract(schemas)` adapts a map of root path → schema into the contract seam consumed by capability-gated write paths (e.g. [tosijs](https://github.com/tonioloewald/tosijs)'s agent surface): `check()` judges a proposed whole-root value and returns `true` or an `Error` carrying the refusal reason; `describe()` returns the serializable per-root contract.

```typescript
import { agentContract } from 'tosijs-schema'

const contract = agentContract({
  'app.order': s.object({ item: s.string, qty: s.number }),
})

contract.check('app.order.qty', 'x', {
  root: 'app.order',
  proposed: { item: 'yuzu', qty: 'x' },
})
// Error: contract violation at app.order.qty — qty: Expected number

contract.describe() // plain JSON Schemas — "what's legal", shippable over the wire
```

Deep writes are judged as the whole root they would produce, so `required` on siblings, cross-field constraints, and root-level `$predicate`s all participate. Validation is strict by default (a gate that samples isn't a gate); pass `{ strict: false }` to opt into sampled validation for huge roots.

**Uncontracted paths: know which `true` you got.** `check()` returns `true` both for *"this write is valid"* and for *"this path touches nothing I contract"* — deliberate, since a surface may contract only a subset. But the two are indistinguishable at the call site, so the natural `if (verdict !== true) refuse()` performs **no validation at all** over every uncontracted root. Two ways to be explicit:

```typescript
// 1. ask which roots a path touches — the matcher check() itself uses
contract.affectedRoots('app.order[0].qty')  // ['app.order']  ← bracket form included
contract.affectedRoots('app.orderX')        // []             ← not a root
if (contract.affectedRoots(path).length === 0) { /* your call */ }

// 2. or make the gate cover the whole surface
const gate = agentContract(schemas, { unknownPath: 'refuse' })
gate.check('not.contracted', 1) // Error: … touches no contracted root
```

Use `affectedRoots()` rather than hand-rolling `path === root || path.startsWith(root + '.')`: that misses **bracket indexing**, so `app.order[0].qty` reads as uncontracted and skips the gate — a bug invisible to any test suite written in dotted form. Note `affectedRoots` **throws** on a path it can't place: `TypeError` for a non-string, `SyntaxError` for a malformed string. Answering "touches no roots" to a question it cannot evaluate would fail open in the `length === 0` posture above. `check()` returns an `Error` for the same input, since never-throwing is its contract, not this helper's.

**The path grammar (1.14.0).** The gate parses each path into segments and compares segment lists, so the spellings it accepts for one location all match the same root. Where appliers could read a spelling differently (escapes inside quotes, for one), the gate refuses it rather than guess:

| Path | Segments | Under root `app.billing`? |
| --- | --- | --- |
| `app.billing.rate`, `app["billing"].rate`, `app['billing'].rate`, `["app"].billing.rate` | `app`, `billing`, `rate` | yes |
| `app` or `''` | `app` / none | yes, from above (the write replaces the subtree) |
| `app["billing.rate"]` | `app`, `billing.rate` (a quoted key is one segment) | no |
| `app[=billing].rate`, `app[id=1]` | `app`, *any*, … (a selector is resolved from the data at runtime) | **yes**, since it might resolve there |
| `/app/billing/rate` | one key with slashes in it | no |

The rules:

- **Keys:** a key is any run of characters other than `.`, `[` and `]`.
- **Brackets:** a bracket holds one of three things:
  - a selector (anything containing `=`);
  - an index (`[0]`, read as the key `'0'`, so `list[0]` and `list.0` are the same element and `list.00` is not);
  - a quoted key (`["…"]` or `['…']`), with no quote of either kind and no `\` inside. Escapes are refused because appliers disagree on them: lodash reads `app["\billing"]` as `app.billing`, JSON as a backspace. tosijs's own applier has no quoted keys at all; they are accepted for lodash-style surfaces.
- **Malformed paths:** anything else fails closed. That covers `a..b`, `a.`, `a[`, `a[]`, `a[x]`, `a[-1]`, `a[0]b` and `a["\n"]`: `check()` refuses the write whatever `unknownPath` says, and `affectedRoots()` throws.
- **Roots:** a root must be a dotted name, each segment matching `/^[A-Za-z_$][\w$-]*$/` and not `NaN` (tosijs writes the key `NaN` for any non-numeric bracket on an array). An element-scoped root (`list[0]`, `list.0`, `list[id=666]`) is refused at construction, because which element it names is known only from the data; contract the containing array instead.

Through 1.13.0 the matcher was a string-prefix test, and a respelled multi-segment root (`app["billing"].rate`) read as uncontracted. 1.10.0's attempt to fix that with a canonicalizing regex was reverted; this tokenizer is the replacement, and parsing is linear in the path's length.

**What a check costs, and how to call it.** `check()` validates the whole proposed root, strictly, on every call, so each write is O(size of the root). Two consequences:
- **Send one proposal per transaction, not one per path.** A surface that applies N field writes to one root and checks each one separately pays O(N × root size) to say the same thing N times. Assemble the new root once, then `check` it once.
- **Contract fine-grained roots.** `app.order` is cheaper to judge per write than `app`, and a huge root that rarely changes as a whole is the case `{ strict: false }` exists for (sampled validation: 97–145 items checked however long the collection, at the cost of exhaustiveness).

**`describe()` output carries this library's extension keys.** The plain-JSON contract keeps `$predicate`, `$counterexamples`, `$inferred` and any `x-*` keys, so a remote reader sees everything the gate enforces. Most JSON Schema tools ignore unknown keywords, but Ajv's default `strict` mode throws on them. Construct it with `new Ajv({ strict: false })` (or `strictSchema: false`), or strip `$`-prefixed keys before handing the contract to a strict validator. Stripping `$predicate` means that validator won't enforce what the gate does.

**The gate fails closed.** Schemas are deep-copied at construction and again out of `describe()`, so mutating either the original schema object or `describe()`'s return value cannot change what `check()` enforces. Construction validates every schema key against an **allowlist** — the `ENFORCED_KEYWORDS` set `validate` actually implements, plus annotations (`title`, `description`, `default`, `examples`, `$counterexamples`, …) and `x-*` extensions. Anything else — `allOf`/`not`/`$ref`, unimplemented spec keywords, even typos like `minumum` — is refused with an `Error`: a constraint that ships in `describe()` as "what's legal" but is never enforced would be a silent hole; express such constraints via `$predicate` instead. Value-level holes are refused too: `format` outside `ENFORCED_FORMATS`, invalid `pattern` regexes, tuple `items` without an exact `maxItems` cap, and non-primitive `const`/`enum` members. Boolean schemas are legal and enforced (`properties: { key: false }` forbids the key). Protocol breaches fail closed as well: any write touching a contracted root — at it, under it, or above it — without a proposal for that exact root, a mismatched `proposal.root`, and ancestor writes spanning several contracted roots are all refused with an `Error` naming the breach.

### One value, one schema: `contractValidator`

`contractValidator(value, schema)` is the same judgement for a plug that takes a value and a schema, such as tosijs's component contracts:

```typescript
import { setContractValidator } from 'tosijs'
import { contractValidator } from 'tosijs-schema'

setContractValidator(contractValidator)

contractValidator('x', { type: 'number' }) // Error: root: Expected number
```

Don't plug in `validate` itself: it gives no reason, ignores keywords it doesn't enforce, and before 1.16.0 sampled long collections. `contractValidator` returns `true` or an `Error` with the reason, checks every item, and never throws. It refuses what `agentContract` refuses, and since there is no construction step here, two kinds of schema get an `Error` for *every* value:

- one that uses something `validate` doesn't enforce (`allOf`, a typo, a constraint without a `type`). The message names it, and `unenforcedKeywords(schema)` finds it ahead of time.
- one with a `$predicate` while no evaluator is registered. `unenforcedKeywords` doesn't list that, since it depends on your setup and not on the schema.

It walks the schema on every call to check. If you judge one fixed schema at a high rate, `agentContract` does that once, at construction.

### Examples as tests

Two conventions make a contract self-proving:

- **`examples`** (standard keyword) — values the schema must accept
- **`$counterexamples`** (our convention) — values it must refuse; a gate that never says no isn't a gate

`checkExamples(schema)` lints the whole schema tree at definition time: every example must pass its own node, every counterexample must fail. It returns findings (empty = the spec doesn't lie); an entry that passes structurally but sits under a `$predicate` with no evaluator registered, or whose evaluator says it did not judge it (`scope.refused`), is reported as `unverifiable`.

### `$predicate`: computed checks

A `$predicate` is the source of a function, for the checks JSON Schema can't express. It is inert until you register an evaluator with `setPredicateEvaluator()`. Importing `tjs-lang/schema` registers tjs-lang's, which runs only the sources you have marked as trusted:

```typescript
import { trustPredicate } from 'tjs-lang/schema' // also registers the evaluator
import { validate } from 'tosijs-schema'

const Cart = { type: 'array', $predicate: trustPredicate('(cart) => cart.length >= 3') }

validate([1, 2, 3], Cart) // true
validate([1], Cart)       // false
```

**A `$predicate` is code.** Trust sources you wrote. Never trust one that arrived as data, in a request, a file, or the schema you are about to validate with.

This library treats the string as opaque. The canonical format is tjs-lang's [`$predicate` source format](https://github.com/tonioloewald/tjs-lang/blob/main/docs/predicate-source-format.md): one arrow function, or a cluster of function declarations whose last one is the entry. A predicate runs last, only on a value that matches the rest of its node, and never on `null` or `undefined`, even where the `type` allows them.

**If you write an evaluator,** it is called as `(source, value, scope)` and accepts by returning exactly `true`. `scope` is one object per validation, the same for every call that validation makes, so you can key prepared work or a budget to it. When you can't judge a value (an unverifiable source, a budget spent), say so:

```typescript
setPredicateEvaluator((source, value, scope) => {
  if (!canRun(source)) {
    if (scope) scope.refused = 'untrusted source'
    return false
  }
  return run(source, value) === true
})
```

A bare `false` means the predicate ran and said no, and a union counts it as a branch that didn't match. `scope.refused` makes the whole validation `false`, with `Not judged by its $predicate: <reason>` through `onError`, unless an earlier `anyOf` branch already matched. `filter` returns that as an `Error`.

**This works only with an evaluator that sets it.** One that answers a bare `false` for a value it didn't judge lets a `oneOf` accept a value that matches two of its branches (always the case through 1.14.0; tjs-lang through 0.14.7 answers that way). Until yours sets it, use `anyOf`, or make the branches exclusive by structure, with a `const` discriminator or `additionalProperties: false`.

**Extension-key guarantee:** `validate` ignores — and never mutates — unrecognized `$`-prefixed keys (and `x-*` keys), so conventions like `$counterexamples` and future `$exercise` metadata are safe to standardize on and travel with the schema.

## Monadic Pipelines

Type-safe function chains with schema validation:

```typescript
import { M, createM } from 'tosijs-schema'

const greet = M.func(
  s.object({ name: s.string }),
  s.object({ greeting: s.string }),
  (input) => ({ greeting: `Hello, ${input.name}` })
)

const pipeline = createM({ greet, ... })

const result = await pipeline
  .greet({ name: 'World' })
  .anotherStep()
  .result()
```

## LLM / OpenAI Integration

Works directly with OpenAI Structured Outputs:

```typescript
const response = await openai.chat.completions.create({
  model: 'gpt-4o',
  messages: [...],
  response_format: {
    type: 'json_schema',
    json_schema: {
      name: 'extraction',
      strict: true,
      schema: MySchema.schema, // Direct - no conversion needed
    },
  },
})
```

No `zod-to-json-schema`. No conversion artifacts. Fewer tokens.

## Performance

```
[Array 1M items]                        Hot JIT
  tosijs (default):    118ms            (1.2x vs Zod)
  tosijs (sampling):   0.05ms           (checks 98 items, not 1M)
  TypeBox (JIT):       3.6ms            (39x vs Zod)
  TypeBox (interp):    88ms             (1.6x vs Zod)
  Zod:                 142ms

[Dict 100k keys]                        Hot JIT
  tosijs (default):    17ms             (1.6x vs Zod)
  tosijs (sampling):   1.7ms            (checks 98 values, not 100k)
  TypeBox (JIT):       4.5ms            (6x vs Zod)
  TypeBox (interp):    12ms             (2.2x vs Zod)
  Zod:                 27ms
```

Measured with `bun bench.ts` on Bun 1.4.2, Zod 4.6.7 and TypeBox 0.34.52 (December 2026). Earlier versions of this table had a full scan at 2x Zod's speed, against an older Zod.

**Key insight:** TypeBox's JIT compilation produces the fastest full check, at the cost of `new Function`. tosijs-schema checks at about Zod's speed with nothing to compile, and can sample a large trusted collection when you ask it to.

## Design Decisions

| Decision | Rationale |
|----------|-----------|
| Every item checked by default (v1.16.0) | A caller who writes `validate` expects a check. Two of our own projects had used the sampling default to check data they didn't trust |
| Sampling is opt-in, `{ strict: false }` | Checks 97–145 evenly spaced items of a collection of 194 or more, always the first and last |
| `maxProperties` enforced in every mode (v1.9.0) | O(N) in own keys, counting non-enumerable ones too (v1.11.0 — the earlier `max+1` short-circuit can't see keys `for..in` skips); only schemas that declare a count keyword pay it |
| `additionalProperties: false` enforced (since v1.5.0) | Unknown keys are refused; previously a falsy-check bug skipped this — use `filter()` for lenient intake that strips extras instead |

## Test Coverage

<!-- coverage:readme (generated by make-coverage.ts — do not hand-edit) -->
```
File             | % Funcs | % Lines | Uncovered Line #s
-----------------|---------|---------|-------------------
All files        |   99.79 |   99.84 |
 src/contract.ts |  100.00 |  100.00 |
 src/formats.ts  |  100.00 |  100.00 |
 src/infer.ts    |  100.00 |  100.00 |
 src/monad.ts    |  100.00 |  100.00 |
 src/schema.ts   |   98.94 |   99.19 | 430-436
```

412 tests, 4957 assertions.
<!-- /coverage:readme -->

## Licence

Code is [Apache-2.0](LICENSE). Documentation and other content, including the code samples in the docs, are [CC0 1.0](LICENSE-CONTENT): public domain, no attribution needed. The exception is the logo: it is [CC BY 4.0](LICENSE-LOGOS), so use it freely, but credit it. What you make with it is yours. Versions up to 1.14.0 remain MIT.
