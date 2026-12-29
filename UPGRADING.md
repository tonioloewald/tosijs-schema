# Upgrading tosijs-schema

What to change when you move to each release that broke something, newest first. The [CHANGELOG](./CHANGELOG.md) has the full list of changes, and the [README](./README.md#versioning--stability) says what this project counts as breaking.

## To 1.17.0 (from 1.16.x) — a call that does too much work fails

Most code needs no change. Five things can fail that didn't:

| Case | ≤ 1.16.4 | 1.17.0 | If you hit it |
| --- | --- | --- | --- |
| `validate` or `filter` doing more than 100 million steps, plus 2,000 for each value in the data | runs until done, however long | **fails**: `ran out of its work budget` | simplify the schema, or pass `{ budget: Infinity }` for a schema and data you trust. `M.func` and `contractValidator` take no budget: simplify, or call `validate` yourself |
| a schema given to `agentContract` or `contractValidator` with a `$predicate` on a node whose union lets `null` in by accident, such as `anyOf: [{ type: 'string' }, {}]` | constructs, and `null` skips the predicate | **refused**, naming the node | add a `type`; or, if `null` is fine, name it: `type: ['string', 'null']`, `null` in the `enum`, or a `{ type: 'null' }` branch |
| a keyword that holds the wrong kind of thing: `minimum: [5]`, `pattern: ['a']`, `required: 42`, `format: 5` | read as 5; read as `a`; throws; ignored | **fails** | give the number, the list, or the text. `unenforcedKeywords(schema)` lists them. `minimum: '5'` still works |
| `format: 'uri'` with a host name of over 253 characters that isn't plain ASCII | passes on Node, and took seconds for a long one | **fails** | nothing: no real host name is that long |
| a `pattern` too large for the engine to compile, in one branch of a union | only that branch fails | **the whole call fails**: `ran out of its work budget` | shorten the pattern |

A step is about one value put to one schema node, so a list of a million plain rows doesn't come close. What does is a union of a thousand branches tried on hundreds of thousands of strings, or unions nested ten deep over thousands of rows: calls that took several seconds.

**If you take schemas or data from strangers,** set a budget of your own. The built-in one grows with the data and allows up to a few seconds even for a small message: `validate(data, schema, { budget: 1_000_000 })` mostly stops within 10 to 40 ms, and took 300 ms at worst in our tests. See [Work budget](./README.md#work-budget) for what it can't stop.

If you show `onError` messages to people or match on them, `root: ran out of its work budget` is a new one. It can follow an ordinary mismatch.

## To 1.16.0 (from 1.15.x) — `validate` and `filter` check every item by default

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

## To 1.15.0 (from 1.14.x) — `date-time` reads the offset; three small tightenings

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

New: [`contractValidator`](./README.md#one-value-one-schema-contractvalidator), and a [scope](./README.md#predicate-computed-checks) that lets a `$predicate` evaluator say it did not judge a value. The licence is now [Apache-2.0](./README.md#licence); earlier versions remain MIT.

## To 1.14.0 (from 1.13.x) — `filter` drops forbidden keys; `agentContract` parses paths

Where `filter` can't fit the data to any `anyOf`/`oneOf` branch, it used to hand the data back with every key intact. With `skipValidation` that was the result you got, so a key that an `additionalProperties: false` beside the union forbids (`isAdmin`, say) came straight through. It now drops the keys that a schema beside the union forbids outright, including inside nested `properties` and `items`, and leaves everything else alone. Such a key can never validate, so no valid data is lost. `validate` is unchanged.

| Case | ≤ 1.13.x | 1.14.0 |
| --- | --- | --- |
| `skipValidation`, no union branch fits, a key the union's siblings forbid | key **kept** | key **dropped** |
| both `anyOf` and `oneOf` meet in one merge (an `anyOf` beside a `oneOf` whose branch has its own `anyOf`), data valid except for a forbidden key | **`Error`** | key dropped, data returned |

**Migration:** if you read a forbidden key out of a `skipValidation` result, read it from the input instead; `filter` was never meant to return it. The second row is a loosening and needs nothing.

`agentContract` now places writes with a path tokenizer instead of a string-prefix test ([the grammar](./README.md#agent-contracts)):

| Case | ≤ 1.13.x | 1.14.0 |
| --- | --- | --- |
| a respelled root: `app["billing"].rate`, `["app"].billing`, root `app.billing` | **uncontracted**, so `check()` passed it unvalidated | contracted (refused without a proposal for `app.billing`) |
| a selector where a root segment goes: `app[=billing].rate` | uncontracted | touches every root it might reach |
| a malformed path: `a..b`, `a[`, `a[x]`, `a[0]b` | judged by prefix, usually uncontracted | `check()` → `Error` whatever `unknownPath` says; `affectedRoots()` throws `SyntaxError` |
| a root outside the grammar: `''`, `list[0]`, `list.0`, `list[id=5]`, `/app/order`, `' app'` | constructed | **throws** at construction |

**Migration:** contract the containing array rather than an element (`'app.list'`, not `'app.list[0]'`). Spell roots as dotted names. If an agent can send a malformed path, it now gets a refusal, which is what it should have got. If you build proposals with your own prefix test (as tosijs does), a respelled path now arrives without one and is refused; build them from `affectedRoots(path)` to get it accepted.

## To 1.13.0 (from 1.12.x) — `filter` and unions

`filter` now applies the keywords beside an `anyOf`/`oneOf`, as `validate` always has, so data it used to refuse or strip wrongly now filters correctly. That changes its output in two narrow ways when a schema has a union. `validate` is unchanged.

| Case | ≤ 1.12.x | 1.13.0 |
| --- | --- | --- |
| a union beside `properties`, `additionalProperties` unset, data with an undeclared key | key kept | key **stripped**, the same as for an object without a union |
| both `anyOf` and `oneOf`, invalid data, a key only the `oneOf` branch declares | key silently dropped, data returned | **`Error`**, as `oneOf`-only schemas already did |

**Migration:** to keep undeclared keys, declare them or set `additionalProperties: true` (`.open`). For the second row, handle the `Error`, since the old result had silently dropped a field.

Also new: types resolve under `moduleResolution: "nodenext"`. Before this release a TypeScript Node project got no types at all.

## To 1.12.0 (from 1.11.x) — no more guessing what `validate` was handed

`validate`, `filter` and `M.func` take a builder **or** a plain schema. Until now any object with a `schema` key was treated as a wrapper and replaced by that key's value, so a plain schema carrying a stray `schema` key (usually a `$schema` typo) validated **everything**. Builders are now branded, so detection is a fact, and a non-builder object with a `schema` key is **refused** as ambiguous instead of guessed at.

| Second argument | ≤ 1.11.0 | 1.12.0 |
| --- | --- | --- |
| a builder (`s.object(…)`) or a plain schema | validates | unchanged |
| `{ type:'object', required:['a'], schema:true }` (stray key) | **accept-all** | refused |
| a wrapper, e.g. `{ name, strict, schema }` (the OpenAI `json_schema` envelope) | unwrapped to `schema` | refused |
| `s.array({ type: 'string' })` (plain schema into a combinator) | built an array with **no `items`** (any elements pass) | throws, naming the argument |

Refused means `validate` returns `false` (with an `onError` reason naming the problem), `filter` returns an `Error`, and `M.func` throws when you construct it — never a silent pass. The refusal applies only to the argument you pass; inside a schema tree a `schema` key is an ordinary unknown keyword and is ignored (as are all unknown keywords — `unenforcedKeywords()` lists them).

**Migration:** pass the schema itself — `validate(data, envelope.schema)` rather than `validate(data, envelope)`. For a stray key, delete it. For a combinator, pass a builder (`s.string`, not `{ type: 'string' }`) — `s.array`, `s.object`, `s.record`, `s.tuple` and `s.union` now throw a `TypeError` naming the offending property or index. TypeScript callers can't hit this; JS, `as any` and deserialized config could. Builders from another installed copy of tosijs-schema still work (the brand is a `Symbol.for` registry symbol, and pre-brand builders are recognised by their `validate` method).

## To 1.11.0 (from 1.10.x) — the fail-open sweep

Four earlier releases each closed one member of this class as it was reported. This closes the rest together, so the migration is one read instead of four.

| Case | ≤ 1.10.2 | 1.11.0 |
| --- | --- | --- |
| a **non-enumerable** own property vs `additionalProperties: false` | passes as though absent | **fails** |
| a non-enumerable property under `additionalProperties: <schema>` | never validated | **validated** |
| a non-enumerable property vs `min`/`maxProperties` | uncounted | **counted** |

**Who this affects:** almost nobody validating JSON — `JSON.parse` cannot produce a non-enumerable property. It affects code validating **live JS objects**, which is what `agentContract` receives. The old behavior was that *no check happened*, so a new failure is a check that finally ran.

**Migration:** for `Unexpected <key>`, strip the hidden property (`filter()` already drops them), declare it, or use `.open`.


On cost: the enumeration change measured **10–20% faster** than the `for..in` + per-key `hasOwnProperty` loop it replaced (a 1000-key object under `additionalProperties`). One trade-off is real, though: `maxProperties` no longer short-circuits at `max + 1`, because a correct count has to include keys `for..in` skips — so a huge object with a small declared ceiling now enumerates once instead of stopping early.

## To 1.10.0 (from 1.9.x) — one `agentContract` fail-open closed

**Only affects `agentContract` construction.** `validate`, `filter` and `inferSchema` are unchanged.

| Case | ≤ 1.9.0 | 1.10.0 |
| --- | --- | --- |
| a gate schema carrying a stray `schema` key | constructs — and becomes an **accept-all gate** | **throws** at construction |
| `{ strict: 0 }` / `{ strict: '' }` (e.g. from a parsed config) | silently builds a **sampling** gate | **throws** |

**Migration:** if construction throws naming `root.schema`, remove that key — it was never enforced. If it throws on `strict`, pass a real boolean.

Also new (additive, from [#10](https://github.com/tonioloewald/tosijs-schema/issues/10)): `affectedRoots(path)` to ask which contracted roots a write touches, and `{ unknownPath: 'refuse' }` to make the fail-closed posture explicit — see [Agent Contracts](./README.md#agent-contracts).

## To 1.9.0 (from 1.8.x) — closes a fail-open; `maxProperties` newly enforced

`validate` now enforces **`maxProperties`** in its default (non-strict) path, which it previously *ignored* — a strict-only "ghost constraint" ([#9](https://github.com/tonioloewald/tosijs-schema/issues/9)). This is a validation tightening, so it's breaking:

| Schema | ≤ 1.8.1 (default `validate`) | 1.9.0 |
| --- | --- | --- |
| `{ maxProperties: 1 }` on `{ a: 1, b: 2 }` | pass (ignored) | **fail** (too many props) |

Only affects schemas that declare `maxProperties`. The check short-circuits at `max + 1`, so it's O(min(N, max+1)) — cheap for normal ceilings, and objects without the keyword are untouched. `{ strict: true }` and `agentContract` already enforced it, so anything gated through them is unchanged. **`filter()` shares this enforcement** — it re-validates its stripped result, so filtering an over-ceiling object against a `maxProperties` schema now returns an `Error` where 1.8.x returned the (still-over-ceiling) data (`filter` strips unknown keys, not surplus dictionary entries). If a schema was leaning on the old skip, drop the `maxProperties` keyword or raise the ceiling. Everything else is additive.

## To 1.8.0 (from 1.7.x) — closes a fail-open; two keywords newly enforced

`validate` now enforces **`oneOf`** and **`exclusiveMinimum`/`exclusiveMaximum`**, which it previously *ignored* (returning `true` for values they forbid — [#8](https://github.com/tonioloewald/tosijs-schema/issues/8)). This is a validation tightening, so it's breaking:

| Schema | ≤ 1.7.0 | 1.8.0 |
| --- | --- | --- |
| `{ oneOf: [{type:'string'}] }` on `42` | pass (ignored) | **fail** (matches no branch) |
| `{ exclusiveMinimum: 0 }` on `0` | pass (ignored) | **fail** |
| a value matching **two** `oneOf` branches | pass | **fail** (oneOf = exactly one) |

If you were relying on `oneOf` being a no-op, note it now has real exactly-one-match semantics (a value matching two branches is rejected — prefer `anyOf` for discriminated unions). New in this release: `unenforcedKeywords(schema)` to detect keywords still outside the enforced set, and `setWarnings(false)` to silence the `oneOf` cost warning. Everything else is additive.

## To 1.7.0 (from 1.6.x) — one BREAKING validation change

`format: 'date-time'` now enforces **RFC 3339** instead of `Date.parse`. Strings that aren't valid RFC 3339 date-times now fail — they were accepted before but a conforming validator (Ajv, etc.) always rejected them, so schemas carrying them never travelled.

| Value under `format: 'date-time'` | ≤ 1.6.1 | 1.7.0 | Fix |
| --- | --- | --- | --- |
| `2020-01-01T10:00:00Z` | pass | pass | — |
| `2020-01-01` (date only) | pass | **fail** | use the new `s.date` (`format: 'date'`) |
| `2020-01-01 10:00:00` (space) | pass | **fail** | make it a `T`: `2020-01-01T10:00:00Z` |
| `Jan 1 2020` | pass | **fail** | normalise to RFC 3339, or drop `format` |

Also new: **`format: 'date'`** (RFC 3339 full-date) is now enforced — previously it was an ignored annotation, so a non-date string with `format: 'date'` now fails. And `inferSchema(…, { formats: true })` labels date-only columns `date` (not the invalid `date-time` 1.6.x emitted). Everything else is additive.

## To 1.6.0 (from 1.5.x)

Additive — nothing that validated before is rejected now. New: [`inferSchema`](./README.md#infer-a-schema-from-data), open objects (`.open`), and multi-type `type` arrays now validate as unions. Optional-but-recommended: if you `inferSchema`, note its output now carries `$inferred: true` at the root (pass `{ marker: false }` to omit).

## To 1.5.0 (from 1.4.x) — BREAKING

**1.5.0 makes `validate` enforce what your schemas already declared.** Several fail-open validator bugs were fixed, and data that previously slipped through is now refused:

| Before (≤ 1.4.0) | 1.5.0+ | If you relied on the old behavior |
| --- | --- | --- |
| `additionalProperties: false` ignored — extra keys passed | extra keys rejected (incl. `constructor`, `__proto__`) | model open objects with **`.open`** or `s.record(s.any)`; or strip extras with `filter()` first |
| `minItems`/`maxItems` ignored without an `items` schema | enforced | intended, no action |
| `strict` didn't reach into `anyOf` branches | it does | intended, no action |

This shipped as a minor (see [the policy](./README.md#versioning--stability)), which broke consumers whose schemas were *accidentally* open (they had no way to spell an intentionally-open object until `.open` in 1.6.0 — that gap is why it bit hard). If you can't adopt yet, pin `1.4.0`; note that pinning retains a known validation bypass, so treat it as a short migration window.
