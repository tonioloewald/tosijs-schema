# Project Context: `tosijs-schema`

## 1. Project Overview
**tosijs-schema** is a lightweight, high-performance, schema-first alternative to Zod. It is designed specifically for:
1.  **LLM Agents:** Produces clean, flat, strict JSON Schemas optimized for OpenAI Structured Outputs.
2.  **Runtime schemas, no preparation:** Validates plain JSON Schema directly at about Zod's speed, with no compile step and no `eval`. Large trusted collections can opt in to sampling.
3.  **Type Safety:** Infers TypeScript types directly from the schema definitions.

**Core Philosophy:**
* **Schema-First:** The source of truth is a standard JSON Schema object.
* **Validation-Only:** Unlike Zod, it does *not* transform or coerce data. It checks structure in-place.
* **Strict by Default:** Objects are non-extensible (`additionalProperties: false`) and all keys are required by default — `.open` / `s.object(props, { additionalProperties: true })` opts a single object into admitting unknown keys (for protocols you don't control).

## 2. Key Architecture

### A. The Schema Builder (`src/schema.ts`)
The library exposes a proxy `s` that builds JSON Schema objects via a fluent API.
* **Implementation:** It uses a recursive `Base<T>` interface ("The Lie") for TypeScript inference, backed by a `create()` function ("The Truth") that builds the actual JSON object.
* **Proxy:** `s` uses a Proxy to lazily generate primitive schemas (`s.string`, `s.number`).
* **Convenience:** All schema builders expose a `.validate(data)` method for DX, which proxies to the standalone validator.

### B. The Validator (`src/schema.ts`)
The `validate` function is the core engine.
* **Signature:** `validate(value, schemaOrBuilder, options?)`
* **Behavior:** Returns `boolean`. **Never throws on a well-formed schema** (invalid `pattern` regexes fail closed, and since 1.17.0 so does a keyword holding the wrong kind of thing, such as `required: 5` or `minimum: [5]`; an **unreadable property** — a throwing getter, or the poison-pill `callee` on a plain `arguments` object — fails closed as `Unreadable <key>` rather than propagating; a throwing `onError` callback or `$predicate` evaluator escapes, and so does a TypeError or stack overflow from a malformed schema such as `{ anyOf: [null] }`; the gates catch all of these). Allocation is minimal (one path array; anyOf branch trials allocate an options object).
* **Optimization:**
    * **Every item is checked by default (1.16.0; sampling was the default through 1.15.x).** `{ strict: false }` opts in to sampling: an array or dictionary of 194+ items has 97–145 evenly spaced items checked (a step of `floor(length / 97)`), always the first and last. That is O(1) only for `validate` on an array: a dictionary still lists its keys, and `filter` still copies everything. The positions depend only on the length, so sampling is for trusted data only. Only the literal `false` samples (`fullScan` is the deprecated alias); `0`, `''`, `null` and `undefined` check in full. `filter` works the same way.
    * **Caps come before unions (1.16.0).** `const`, `enum`, `type`, `maxLength`, `maxItems` and `maxProperties` are checked before the node's `anyOf`/`oneOf` (`capRefusal`), so an over-cap value never reaches a branch's regex or `$predicate`. `filter`'s trials ask it about the union's siblings first.
    * **Sparse arrays (1.16.1):** the schema alone settles `undefined`, so once one blank (a hole or an `undefined` item) has passed the item schema, the others are skipped. An array that is nearly all holes is read by its own keys, so a claimed `length` of 4 billion costs nothing. Listing keys makes a string per item, so `heldIndexes` does it only where it is clearly quicker than counting, which also keeps the memory near what counting uses except for millions of items in a very long, nearly empty array: few items so far, and 100 random places in the rest all holes. `filter` keeps the holes. Read by key, an index that only an altered prototype or a Proxy's `get` trap supplies isn't seen; JSON and structured clone can't produce one. `inferSchema` reads such a sample the same way (1.16.4).
    * **Work budget (1.17.0, board #6055):** `work(steps)` counts down one module-level number, and running out throws `OUT`, which every `catch` on the way must rethrow (read as "this branch didn't match", it would let an open branch accept). `validateResolved` and `filter` open a budget, and put back the outer call's when they end; everything inside goes through `check` and `filterResolved`, which don't. The option is `budget` on `validate`, `filter` and `agentContract`, a number of steps (`Infinity`: no limit). Unset, it is `BASE` steps plus `PER_VALUE` per value in the data, counted by a generator only once the base is spent, without running getters. **Whatever loops, lists or recurses must call `work` first**, with whole numbers (Node allocates for fractions). All of it lives in `src/budget.ts`, with counted versions of what a sender can make slow: `keysOf`, `ownKeys`, `listed`, `same`, `limit`, `matches`. `counted.test.ts` reads the source and wants a comment on every loop (`counted:` or `free:`), `budget.test.ts` has a case for each call of `work`, `repeatable.test.ts` lists everything kept between calls and checks that no answer changes as a process gets busy or runs out of stack (never cache a failure, and never read "it threw" as "no match": `matches` ends the call instead, and `outOfStack` tells the two apart elsewhere), and `hostile` in test-helpers.ts holds shapes that must stay quick, on Bun and on Node. When it runs out, `scope.refused` is set, so `checkExamples` says `unverifiable`.
    * **Number keys on Node:** V8's `Map` and `Set` take quadratic time over ordinary numeric names such as multiples of 65,536, so never key one by property name; use an object with no prototype (1.16.3). `ownKeys` (`getOwnPropertyNames`, which also sees hidden properties) and copying with `{ ...o }` are quadratic over number keys a sender chose to collide, and `Object.keys` isn't, so `keysOf` can charge before a copy. Asking `Object.keys` first slowed 20,000 rows keyed by id by 33% on Node and 59% on Bun, so the budget charges for the collisions after the listing: one such object still runs to the end, many don't (board #6104).
    * **`maxProperties`/`minProperties`** on objects are enforced in every mode (v1.9.0, closing #9 — formerly a strict-only "ghost constraint") and count **non-enumerable own properties** too (v1.11.0 — they used to be invisible). Cost is O(N) in own-key count via one native `getOwnPropertyNames`; only schemas that DECLARE a count keyword pay it, and it does not defeat value stride-sampling. (1.9.0's `max+1` short-circuit is gone: a correct count must include non-enumerable keys, which only a materializing call reports.)
* **Enforcement notes:** `additionalProperties: false` rejects unknown keys — including **non-enumerable** own properties as of v1.11.0, which previously escaped every data walk; prototype-chain keys remain ignored (and `s.object()` emits `additionalProperties: false` by default); `minItems`/`maxItems` apply with or without an `items` schema; typeless schemas apply object/array keywords when the value matches (JSON Schema semantics); `format` values outside `ENFORCED_FORMATS` are ignored annotations (but refused by `agentContract`). `oneOf` (exactly-one) and `exclusiveMinimum`/`Maximum` enforced since 1.8.0 (`oneOf` is expensive — can't short-circuit — and warns once per process via `console.warn`, silenceable with `setWarnings(false)`).
* **`$predicate`:** pluggable computational validation, inert until `setPredicateEvaluator(fn)` installs an evaluator (it returns the previous one, so a caller can restore it); `getPredicateEvaluator()` reads the current one (or `null`). With an evaluator installed, it runs LAST, on a value that already matches the node's other keywords (1.15.0; before, right after `type`), and never on `null`/`undefined`: the node's `type` settles those, so with NO `type` they pass unasked (board #5864). `unenforcedKeywords` reports such a node and the gates refuse it. With `const`/`enum`/`anyOf`/`oneOf`, those decide about `null`, and since 1.17.0 the gates refuse a node where they let it in without the schema naming it (`nullWay` in contract.ts, board #5888). Only `true` accepts. A `$predicate` is code: tjs-lang's evaluator runs only sources marked with `trustPredicate(source)`; never trust one that arrived as data. The canonical source format is tjs-lang's (`docs/predicate-source-format.md` there): one arrow function, or a cluster whose last function is the entry; the string is opaque here. The evaluator is called as `(source, value, scope)`: `scope` (`PredicateScope`, 1.15.0) is one object per top-level validation, shared with its union branch trials. An evaluator sets `scope.refused` to a reason when it did not JUDGE the value; the whole validation is then `false` with `Not judged by its $predicate: <reason>`, and a union stops there instead of counting a non-matching branch. This depends on the evaluator setting it: a bare `false` is an ordinary no. `filter`'s trials are separate validations, each with its own scope; one that wasn't judged makes `filter` return an `Error`, never a strip against another branch. The scope is allocated only when an evaluator is registered.

### B2. Filter (`src/schema.ts`)
* **`filter(data, schemaOrBuilder, opts?)`** strips what the schema doesn't allow, then validates the result. It returns the stripped data or an `Error`, and never throws. Keys survive if they are declared in `properties`, or if `additionalProperties` is `true` or a schema (extras are filtered through it). With `additionalProperties` unset or `false`, undeclared keys are stripped. A key forbidden by `properties: { key: false }` makes it return an `Error` (it is not stripped). See DECISIONS.md.
    * **Nested unions (1.16.2):** each branch is stripped together with the union's siblings. A key (or an array's `items`) only the siblings declare gets one answer, held (`Kept`) while that union's branches are tried and then dropped; what a branch itself declares is never held. Where both declare the key, or the next union sits directly in a branch of a node with both `oneOf` and `anyOf`, each branch merges into a schema of its own and is filtered separately, so nesting those still multiplies per level.
* **Unions (1.13.0):** each `anyOf`/`oneOf` branch is stripped against itself MERGED with the union's siblings. A key survives if either side declares it and neither forbids it, recursively through shared `properties` and object `items`. The result must validate against both. `oneOf` prefers the branch the original data already matches, and otherwise keeps the least lossy unique fit. With both unions, `anyOf` is treated as a sibling of each `oneOf` branch. Where two unions meet in one merge, that node sheds only the keys a side forbids (`additionalProperties: false`, key undeclared beside it) and validation decides the rest, so the worst case is a loud `Error`, never a silently dropped valid key. A bare union (no siblings) takes a fast path.
* **`skipValidation`** is best-effort. Where no branch fits, that part comes back with only the sibling-forbidden keys dropped (recursively through declared `properties` and `items`, since 1.14.0) and nothing says so. A key that an `additionalProperties: false` *beside the union* forbids is never returned; one forbidden only inside a branch can be, since no branch fit.

### C. Agent Contracts (`src/contract.ts`)

Adapters for capability-gated write paths (tosijs's agent surface, or anything with the same seam shape).
* **`agentContract(schemas, options?)`:** Maps root path → schema into `{ check, describe, affectedRoots }`. `check(path, value, proposal?)` judges the whole-root `proposal.proposed` (never walks paths itself) and returns `true | Error` (the Error message is the refusal reason; a non-string `path` is refused, never thrown). Options: `{ strict: false }` allows sampling (strict by default); `{ unknownPath: 'refuse' }` (default `'allow'`) makes a write touching NO contracted root a breach — an unrecognized value throws at construction rather than falling back to `'allow'`. **`affectedRoots(path): string[]`** (1.10.0) returns the contracted roots a write touches — at, under, or ABOVE — and is the matcher `check()` itself uses, so callers never re-derive it (the hand-rolled version misses `r[0].x`, silently). **It parses paths (1.14.0):** paths are tokenized into segments and compared as segment lists, so accepted respellings match (`app["billing"].rate` is under root `app.billing`); a quoted key is one segment, with no quotes or backslashes inside (escapes are refused: lodash and JSON read them differently); a selector (`[id=5]`, `[=key]`) matches any segment, since the data decides where it lands; an index reads as its key (`[0]` ≡ `.0`). A malformed path fails CLOSED (`check()` → Error whatever `unknownPath` says; `affectedRoots()` throws `SyntaxError`). Roots must be dotted names (each segment `/^[A-Za-z_$][\w$-]*$/`, never `NaN`); element-scoped roots (`list[0]`, `list.0`, `list[id=5]`) are refused at construction. The full grammar is in README → Agent Contracts → "The path grammar". Through 1.13.0 this was a string-prefix test that a respelled root escaped; 1.10.0's canonicalizing regex was reverted (four bypasses, quadratic on hostile input).
* **Fail-closed invariants (do not weaken):** schemas are deep-copied at construction AND out of `describe()` (mutation cannot disarm the gate); construction validates against an ALLOWLIST — any key outside `ENFORCED_KEYWORDS` (exported beside the walk in `schema.ts`) + annotations + `x-*` throws, which catches `allOf`/`not`/`$ref`, typos, and future spec keywords alike — plus value-level holes: `format` outside `ENFORCED_FORMATS`, invalid `pattern` regexes, uncapped tuple `items`, non-primitive `const`/`enum` members, keyword values that switch the keyword off (`type: []`, `multipleOf: 0`, `$predicate: ''`, NaN bounds, a present-but-`undefined` keyword; 1.15.0), nested contracted roots (ambiguous judge), and non-boolean `strict` / unrecognized `unknownPath` (a permissive posture must be reachable only from an absent option); protocol breaches return an Error — any write touching a contracted root (at, under, or ABOVE it, incl. the empty path) without a proposal for that exact root, `proposal.root` mismatch, ancestor writes spanning several contracted roots (one proposal can't cover them — decompose), and a contracted `$predicate` with no registered evaluator. Boolean schemas are legal and enforced (`false` = refuse all, `true` = accept all); a builder is unwrapped only when it really is one (`isBuilder`), so a plain schema with a stray `schema` key is refused instead of silently becoming that key's value. **The one deliberate opening:** `check()` returns bare `true` both for "valid write" and for "touches nothing I contract", so over UNCONTRACTED roots the default gate validates nothing — right for a surface that contracts a subset, wrong if you assumed whole-surface coverage. Use `affectedRoots(path)` to tell the two apart, or construct with `{ unknownPath: 'refuse' }`.
* **`checkExamples(schemaOrBuilder)`:** Definition-time lint. Recursively verifies every `examples` entry passes its own node and every `$counterexamples` entry fails. An entry that passes structurally under a `$predicate` with no registered evaluator, or that the evaluator did not judge (`scope.refused`), reports `unverifiable`: a counterexample nothing judged has not been refused.
* **`contractValidator(value, schema)`** (1.15.0): the per-value twin of `agentContract`, shaped for tosijs's `setContractValidator(contractValidator)`. Returns `true | Error` (the message is `path: reason`), always strict, never throws. Refuses for EVERY value what `agentContract` refuses: anything `unenforcedKeywords` lists (at construction there), and a `$predicate` with no evaluator (at `check()` there). It walks the schema per call; `agentContract` does it once. It has to be that strict because tosijs silences its own "keyword not enforced" warning while a validator is installed.
* **Guarantee:** `validate` ignores and never mutates unknown `$`-prefixed and `x-*` keys — extension conventions ride along safely. Builder unwrapping (1.12.0) is a FACT, not a duck-type: builders carry the brand `Symbol.for('tosijs-schema.builder')` (`BUILDER`; `isBuilder()` also accepts a pre-brand builder's callable `validate`) — neither survives JSON, so wire data can't pose as a builder. A NON-builder object carrying a `schema` key is ambiguous (a `{ name, strict, schema }` wrapper? a stray `$schema` typo?) and is REFUSED on every path: `validate` → `false` + `onError` reason, `filter` → `Error`, `M.func` → throws at construction. Pass `envelope.schema` instead. `unwrap(x)` (public since 1.11.0) is the resolver they share: a builder gives its schema, a plain schema comes back as-is, and the ambiguous shape gives an opaque sentinel, so guard with `isBuilder` first. The refusal is ROOT-ARGUMENT-ONLY: internal re-entry (union branches, `filter`'s re-validation, a builder's own `.validate`, `M.func`, `agentContract`, `checkExamples`) goes through the internal `validateResolved` or, inside a call, `check`, so inside a resolved tree a `schema` key is just an unknown keyword, ignored at every depth. Any new internal caller must use `check` if it is part of a validation, which shares that call's work budget, and `validateResolved` if it starts one; never `validate`. Entry points that refuse: `validate`, `filter`, `M.func` (and `agentContract`, via its allowlist); `checkExamples` is a tree lint and ignores a root `schema` key, and `unenforcedKeywords()` reports it.
* **Cost & protocol:** `check()` validates the whole proposed root strictly, so it is O(root size) per call. A surface should send ONE proposal per transaction (N per-path checks of one root are O(N × root size)) and contract fine-grained roots; `{ strict: false }` is for huge, rarely-whole-written roots. `describe()` keeps `$predicate`/`$counterexamples`/`$inferred`/`x-*`, which Ajv's default strict mode rejects (`new Ajv({ strict: false })`, or strip `$` keys and accept the lost `$predicate` enforcement).
* **`unenforcedKeywords(schema)`:** the honest counterpart to `validate`'s boolean — lists the tree-paths a schema uses that `validate` won't enforce (same walker the gate refuses on, but it reports instead of throwing), so a consumer can warn.
* **`KEYWORD_SHAPES` / `CONSTRAINT_DOMAINS`:** the data tables the gate's construction checks read. One maps each keyword to its well-formed-value predicate and expected shape; the other maps each constraint keyword to the types it applies to (`minLength` → string). Exported for tooling that wants to show the same refusals, such as a schema editor. Treat them as read-only.

### D. Schema Inference (`src/infer.ts`)

* **`inferSchema(sample, opts?)` → JSONSchema:** derive a schema from example data (runtime inverse of `Infer<S>`). Unifies across every array element, presence decides `required`, `null` joins the type union (as do blanks, i.e. holes and `undefined` items, since 1.16.4), structure only (no range constraints), objects open (`additionalProperties: true`). `formats`/`enums` opt-in and conservative; `sampleSize`/`onTruncate` surface capping.
* **Invariant:** `validate(sample, inferSchema(sample))` is always true.
* **`$inferred` marker:** roots are stamped `$inferred: true` (observed vs authored); opt out with `{ marker: false }`. A pure annotation — validate ignores it, agentContract allows it.
* **Tree-shakeable:** its only runtime deps are the tiny shared `src/formats.ts` and `src/sparse.ts`; published as the `tosijs-schema/infer` subpath (~2kB). The legacy `s.infer` builder method is deprecated (first-element, closed) in favor of this.

### E. Shared Format Predicates (`src/formats.ts`)

The single source of truth for string `format` validation (`email`/`uri`/`date-time`/…) and `ENFORCED_FORMATS`, imported by both the validator (`schema.ts`) and the inference sniffer (`infer.ts`). Sharing them guarantees a sniffed format is a subset of the enforced one — an inferred schema can't reject its own sample. Dependency-free (keeps the infer subpath tiny).

### F. Monadic Pipelines (`src/monad.ts`)

The `M` module implements "Railway Oriented Programming" for building safe tool chains (Agents).
* **`M.func(Input, Output, Impl, TimeoutMs?)`:** Wraps a function with strict input/output schema validation (Async) and timeout enforcement (default 5000ms).
* **Errors:** a guarded function throws `SchemaError` (input or output failed its schema) or `TimeoutError` (the impl outran `TimeoutMs`). A synchronous impl can't be pre-empted, so the timeout fires only once it yields. A chain catches either and bypasses its remaining steps.
* **`new M(Registry)`:** Creates a fluent (Async) chain where functions are invoked sequentially. Errors propagate automatically, bypassing subsequent steps.
* **Inference:** TypeScript automatically infers the input/output types of the implementation function from the passed schemas.

## 3. Usage Patterns

### Defining Schemas

```typescript
import { s, type Infer } from 'tosijs-schema'

const User = s.object({
  id: s.string.uuid,
  tags: s.array(s.string).min(1),
  meta: s.any // Permissive type
})

type UserType = Infer<typeof User>
```

### Validation

```typescript
// method style (preferred DX)
if (User.validate(data)) { ... }

// standalone style
import { validate } from 'tosijs-schema'
validate(data, User)

// sample a large TRUSTED collection instead of checking every item
User.validate(data, { strict: false })
```

### Monads

```typescript
import { M, s } from 'tosijs-schema'
const chain = new M({
  step1: M.func(s.string, s.number, (str) => str.length)
})

const result = await chain.step1("hello").result() // Returns number | SchemaError
```

## 4. Testing Strategy
* **Runtime Tests (`*.test.ts`):** Run with `bun test`.
* `src/any.test.ts`: Tests `s.any` behavior.
* `src/monad.test.ts`: Tests the `M` class execution and error flow.
* `src/contract.test.ts`: Tests `agentContract`, `contractValidator`, `checkExamples`, and the `$`-key passthrough guarantee.
* `src/predicate.test.ts`: Tests the `$predicate` keyword and evaluator registration.
* `src/infer.test.ts`: Tests `inferSchema` (incl. the accept-your-own-sample invariant and the `$inferred` marker).


* **Type Tests (`src/inference.types.ts`):** Run with `tsc --noEmit`.
* **DO NOT run this file with Bun.** It contains intentional type errors (using `@ts-expect-error`) to verify compilation failures. It is not designed to execute.



## 5. Known Constraints & Gotchas
1. **`s.any`:** Generates an empty schema `{}`. The validator has special logic to allow `null`/`undefined` when no `type` is present.
2. **Hoisting:** The `validate` function is defined after `create` in `schema.ts`, but attached to the builder via closure. This works fine at runtime but requires care if refactoring order.
3. **No Transformers:** Do not attempt to add `z.transform()` style logic. This library validates data *as is*.

## 6. Roadmap / Future Ideas

### `json-schema-maximus`
A potential future project: a **fully spec-compliant** JSON Schema Draft 2020-12 validator built on agent-99's safe eval.

**Motivation:** All existing spec-compliant validators (TypeBox, Ajv) use `new Function()` / eval for performance. This is architecturally ironic - using code generation to implement a safety specification. They can't run in CSP-restricted or sandboxed environments without workarounds.

**Approach:**
- Use agent-99's safe eval to handle the complex/recursive corners of JSON Schema (`$ref`, `if/then/else`, `allOf/not`, `unevaluatedProperties`)
- Gas-limited execution prevents pathological schemas from causing DoS
- Capability-based security keeps it sandboxed
- Zero `eval` / `new Function()`

**Open questions:**
- Performance: How slow is safe eval for CPU-bound validation? The 7% overhead for tjs is promising.
- Async vs sync: If safe eval requires async, millions of awaits per large dataset could be prohibitive. A sync mode for pure computation (no capability requests) might be needed.

**Goal:** The only JSON Schema validator that isn't architecturally compromised. If it lands within 2-3x of Ajv's speed, that's a compelling tradeoff for security-sensitive environments.

---

# tosijs-schema Examples

> This document is generated automatically by running `bun examples.ts`.

## 1. Basic Object & Metadata

Demonstrates basic primitives, first-class integers, UUID formats, and top-level metadata ($id, $schema).

### Definition
```typescript
const Person = s.object({
  id: s.string.uuid,
  name: s.string.min(2).title("Full Name"),
  age: s.integer.min(0).max(120),
  email: s.string.email.optional,
  tags: s.array(s.string).min(1)
}).meta({
  $schema: 'http://json-schema.org/draft-07/schema#',
  $id: 'https://example.com/schemas/person',
  title: 'Person',
  description: 'A human being record'
})
```

### JSON Schema Output
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "https://example.com/schemas/person",
  "title": "Person",
  "description": "A human being record",
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "format": "uuid"
    },
    "name": {
      "type": "string",
      "minLength": 2,
      "title": "Full Name"
    },
    "age": {
      "type": "integer",
      "minimum": 0,
      "maximum": 120
    },
    "email": {
      "type": [
        "string",
        "null"
      ],
      "format": "email"
    },
    "tags": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "minItems": 1
    }
  },
  "required": [
    "id",
    "name",
    "age",
    "tags"
  ],
  "additionalProperties": false
}
```

## 2. Dictionaries & Property Counts

Demonstrates `s.record` (additionalProperties) with a property count. Both `minProperties` (1) and `maxProperties` (10) are enforced in every mode.

### Definition
```typescript
const AppConfig = s.record(s.union([s.string, s.number, s.boolean]))
  .min(1)   // At least 1 key
  .max(10)  // At most 10
  .describe("Application Feature Flags")
```

### JSON Schema Output
```json
{
  "type": "object",
  "additionalProperties": {
    "anyOf": [
      {
        "type": "string"
      },
      {
        "type": "number"
      },
      {
        "type": "boolean"
      }
    ]
  },
  "minProperties": 1,
  "maxProperties": 10,
  "description": "Application Feature Flags"
}
```

## 3. Unions & Enums

Demonstrates discriminating unions (like `oneOf` / `anyOf`) using Enums to differentiate between Success and Error states.

### Definition
```typescript
const Success = s.object({
  status: s.enum(['success']),
  data: s.object({ id: s.integer }),
  timestamp: s.string.datetime
})

const Error = s.object({
  status: s.enum(['error']),
  code: s.integer,
  message: s.string
})

const ApiResponse = s.union([Success, Error])
```

### JSON Schema Output
```json
{
  "anyOf": [
    {
      "type": "object",
      "properties": {
        "status": {
          "type": "string",
          "enum": [
            "success"
          ]
        },
        "data": {
          "type": "object",
          "properties": {
            "id": {
              "type": "integer"
            }
          },
          "required": [
            "id"
          ],
          "additionalProperties": false
        },
        "timestamp": {
          "type": "string",
          "format": "date-time"
        }
      },
      "required": [
        "status",
        "data",
        "timestamp"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "status": {
          "type": "string",
          "enum": [
            "error"
          ]
        },
        "code": {
          "type": "integer"
        },
        "message": {
          "type": "string"
        }
      },
      "required": [
        "status",
        "code",
        "message"
      ],
      "additionalProperties": false
    }
  ]
}
```

## 4. Tuples

Demonstrates fixed-length arrays where position matters (e.g., [Latitude, Longitude]).

### Definition
```typescript
const Coordinate = s.tuple([s.number, s.number])
  .describe("Lat/Long Pair")
```

### JSON Schema Output
```json
{
  "type": "array",
  "items": [
    {
      "type": "number"
    },
    {
      "type": "number"
    }
  ],
  "minItems": 2,
  "maxItems": 2,
  "description": "Lat/Long Pair"
}
```

## 5. Validation Usage

Demonstrates the flexible `validate` signature. You can pass the builder object directly or the raw JSON schema.

### Code
```typescript
import { s, validate } from 'tosijs-schema'

const User = s.object({
  id: s.integer,
  email: s.string.email
})

const data = { id: 123, email: "alice@example.com" }

// 1. Method Style (Builder)
User.validate(data)

// 2. Functional Style (Builder)
validate(data, User)

// 3. Functional Style (Raw Schema)
validate(data, User.schema)

// 4. External / Literal JSON Object
const externalSchema = {
  type: "object",
  properties: {
    count: { type: "integer" }
  }
}
validate({ count: 10 }, externalSchema)
```

## 6. Agent Contracts & Examples-as-Tests

Demonstrates `agentContract` — the adapter for capability-gated write paths (e.g. the tosijs agent surface). `check()` judges a proposed whole-root value and returns `true` or an `Error` carrying the refusal reason; `describe()` returns the serializable per-root contract. The `examples` / `$counterexamples` conventions make the contract self-proving: `checkExamples()` lints that every example passes and every counterexample fails, at definition time.

### Definition
```typescript
const Order = s.object({
  item: s.string,
  qty: s.number.min(1),
}).meta({
  examples: [{ item: 'kumquat', qty: 3 }],
  $counterexamples: [{ item: 'kumquat' }, { item: 42, qty: 1 }],
})

const contract = agentContract({ 'app.order': Order })

contract.check('app.order.qty', 'x', {
  root: 'app.order',
  proposed: { item: 'yuzu', qty: 'x' },
})
// Error: contract violation at app.order.qty — qty: Expected number

checkExamples(Order) // [] — the spec doesn't lie
```

### JSON Schema Output
```json
{
  "examples": [
    {
      "item": "kumquat",
      "qty": 3
    }
  ],
  "$counterexamples": [
    {
      "item": "kumquat"
    },
    {
      "item": 42,
      "qty": 1
    }
  ],
  "type": "object",
  "properties": {
    "item": {
      "type": "string"
    },
    "qty": {
      "type": "number",
      "minimum": 1
    }
  },
  "required": [
    "item",
    "qty"
  ],
  "additionalProperties": false
}
```

### Refusal Output
```
Error: contract violation at app.order.qty — qty: Expected number
checkExamples findings: []
```

## 7. Inferring a Schema from Data

`inferSchema(sample, opts?)` derives a schema from example data — the runtime inverse of `Infer<S>`. It unifies across EVERY element (a key missing from the first row keeps its column), presence decides `required`, and objects stay OPEN (`additionalProperties: true`) because an inferred schema describes a sample, not a contract. Structure only — it never invents `minimum`/`maxLength` constraints from a sample. Guarantee: `validate(sample, inferSchema(sample))` is always true.

### Definition
```typescript
const rows = [
  { id: 1, tag: 'a', at: '2020-01-01T00:00:00Z' },
  { id: 2, at: '2020-02-01T00:00:00Z' },   // no 'tag'
]

inferSchema(rows)                          // tag → optional
inferSchema(rows, { formats: true })       // sniff 'at' as date-time
```

### JSON Schema Output
```json
{
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "at": {
        "type": "string",
        "format": "date-time"
      },
      "id": {
        "type": "integer"
      },
      "tag": {
        "type": "string"
      }
    },
    "required": [
      "at",
      "id"
    ],
    "additionalProperties": true
  },
  "$inferred": true
}
```

## 8. Open Objects

Objects are strict by default (`additionalProperties: false`). `.open` keeps the declared fields and admits unknown ones — for a shape that belongs to a protocol you don't control, like an LLM chat message whose provider adds `reasoning_content`/`refusal`/`audio` over time. It rejects what is WRONG (a bad `role`) without rejecting what is merely NEWER.

### Definition
```typescript
const ChatMessage = s.object({
  role: s.enum(['system', 'user', 'assistant']),
  content: s.string.optional,
}).open   // or s.object({...}, { additionalProperties: true })
```

### JSON Schema Output
```json
{
  "type": "object",
  "properties": {
    "role": {
      "type": "string",
      "enum": [
        "system",
        "user",
        "assistant"
      ]
    },
    "content": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "role"
  ],
  "additionalProperties": true
}
```