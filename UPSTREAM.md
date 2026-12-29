# UPSTREAM

Issues filed on other repos from findings in this one (per the shared
practices: file, don't fix — never edit the other repo from here).

- ✅ [tosijs#25](https://github.com/tonioloewald/tosijs/issues/25) — Agent
  surface: pin the seam guarantee that contracted-root writes always carry a
  proposal (tosijs-side test). Companion to tosijs-schema 1.5.0's fail-closed
  hardening of `agentContract.check()` (missing proposal ⇒ protocol-breach
  Error). Filed 2026-08-06 from the v1.5.0 pre-release review.
- ✅ [tjs-lang#26](https://github.com/tonioloewald/tjs-lang/issues/26) — export a
  tosijs-schema-compatible `createPredicateEvaluator` and SPECIFY the
  `$predicate` source format (this repo's test stand-ins currently disagree:
  function-cluster vs arrow expression; docs say "evaluator-defined" pending
  this). Align stand-ins/docs to the canonical format when it lands. Filed
  2026-08-06 from the v1.5.0 pre-release review.
  Closed 2026-12-03: specified in tjs-lang's `docs/predicate-source-format.md`
  (0.14.1). Stand-ins and docs here aligned in 1.15.0 (board #4582).
- [tjs-lang#32](https://github.com/tonioloewald/tjs-lang/issues/32) — asks what
  schema-cost / fuel-metering info the ajs VM wants now that tosijs-schema 1.8.0
  enforces the expensive `oneOf`. Rather than design a `schemaCost()`/cost-hook
  API blind, ask the consumer. `unenforcedKeywords()` (the detectability half of
  #8) ships in 1.8.0; the cost/fuel API waits on this answer. Filed 2026-08-23.
  Update (2026-08-24, v1.8.0 review): the review's DX concern that the `oneOf`
  cost warning re-spammed wire-parsed-per-request schemas is resolved in-repo —
  the nudge is now **once-per-process** (not keyed on schema-object identity),
  so #32 is now purely about the VM's cost/fuel-metering needs, not the warning.
  Closed: answered. Our side is the work budget of 1.17.0 (board #6055).
- [tjs-lang#58](https://github.com/tonioloewald/tjs-lang/issues/58) (board #2416) — tjs-lang keeps
  local `x?.schema ?? x` unwraps, so tosijs-schema 1.12.0's #1390 fix (branded
  builders; ambiguous `{schema}` shapes refused) doesn't reach tjs users, and
  `Type('x', { name, schema })` wrappers now fail closed. Suggests switching to
  the exported `isBuilder`. Filed 2026-09-26 from the v1.12.0 pre-release review
  (tjs-lang's suite passes unchanged against 1.12.0).
  Update 2026-10-16: fixed on tjs-lang main in 2f3213f (all eight unwraps use
  `isBuilder`, floor `^1.12.0`). Board #2416 is in tjs-lang's review; #58 closes
  when tjs-lang's next release ships.
- [tosijs#52](https://github.com/tonioloewald/tosijs/issues/52) — `agent.write`
  routes contract proposals with `extendsPath` (a string prefix), while
  tosijs-schema 1.14.0's gate parses paths (#1349). A respelled write the gate
  places under a root (`app[=billing].rate`, which `setByPath` really writes
  under `app.billing`) arrives without a proposal and is refused: safe (it was
  a bypass through 1.13.x) but unexplained. Suggests routing with
  `contract.affectedRoots?.(path)`. Filed 2026-10-25, owner OK'd.

- tjs-lang board [#5796](https://virta.tosijs.net/?5796),
  [#5797](https://virta.tosijs.net/?5797) — INCOMING, with a patch: a scope per
  validation, and `scope.refused`. Shipped in 1.15.0. It takes effect once
  tjs-lang's `createPredicateEvaluator` sets it.

- tosijs board [#5831](https://virta.tosijs.net/?5831) — teach
  `setContractValidator(contractValidator)`, with 1.15.0 as the minimum.
  Answers tosijs's ask, #4318. Filed 2026-12-23. Updated the same day for
  1.16.0: two of its tests assert the old sampling default and will need
  flipping.
- tjs-lang board [#5832](https://virta.tosijs.net/?5832) — its `$predicate`
  format page implies a predicate can see `null` when `type` admits it.
  tosijs-schema never asks. Filed 2026-12-23.
- tosijs-coding-practices board [#5828](https://virta.tosijs.net/?5828) — two
  practice docs give the old sampling rule; and release-doctor could flag
  source files git treats as binary. Filed 2026-12-23.
- tjs-lang board [#5088](https://virta.tosijs.net/?5088) — the owner decided
  2026-12-23 that checks inside tjs sample, and that `Type.strip` and the VM
  look at every item. (An earlier note here had `strip` sampling; the owner's
  later, more specific answer to tjs-lang replaced it.)
- tosijs-platform board [#5840](https://virta.tosijs.net/?5840) — upgrade to
  1.16.0: one test asserts the old default, and `gen.ts` validates model output
  without `strict`. Filed 2026-12-23.
- ✅ haltija board [#5841](https://virta.tosijs.net/?5841) — upgrade to 1.16.0:
  `validateInput` checked request bodies without `strict`, so long lists were
  sampled. Filed 2026-12-23, fixed the same day.
- tjs-lang board [#5864](https://virta.tosijs.net/?5864) — INCOMING question: a
  `$predicate` with no `type` accepts `null` unasked. Kept and documented in
  1.16.1; see DECISIONS.md.
- tjs-lang board [#5889](https://virta.tosijs.net/?5889) — its own array checks
  count through a sparse array's claimed length, as ours did. Filed 2026-12-24.
- tosijs-coding-practices board [#5890](https://virta.tosijs.net/?5890) —
  release-doctor misses a break worded "now returns an Error". Filed 2026-12-24.
- tosijs-coding-practices board [#5920](https://virta.tosijs.net/?5920) — the
  pre-commit rollout's `prepare` line needs a guard, and `core.hooksPath` points
  at a tracked folder. Filed 2026-12-24; ours is guarded.

## Third-party upstream

- **V8 (Node): `Object.getOwnPropertyNames` and `{ ...o }` take quadratic time
  over number keys that share a hash,** and the hash has no secret in it, so a
  sender can choose them: 16,000 keys (200 KB) take 0.8 s on Node 22.22.1 and
  2 ms on Bun. `Object.keys`, `JSON.parse` and assignment are quick. Node
  documents this publicly for `Map` and `Set` as something applications must
  guard against ([nodejs/node#68114](https://github.com/nodejs/node/pull/68114),
  2026-12-11), without mentioning these two. Not reported: saying so to Node
  needs the owner's OK. `chargeCollisions` in `src/budget.ts` works around it.
- **Node 20 to 22: `URL.canParse` starts to answer `false` for hosts such as
  `münchen.de`** after a few thousand calls. `new URL` is right. Seen on 20.10.0,
  20.18.1, 22.22.0 and 22.22.1, not on 18.18.2 or 24.13.0. Reported by somebody
  else: [nodejs/node#67012](https://github.com/nodejs/node/issues/67012), open
  since 2026-10-26. We don't use `canParse` (`src/formats.ts`).
- **V8 ends the process ("RegExpCompiler Allocation failed") when a regular
  expression first runs with the stack nearly full.** Seen on Node 22.22.1. It
  isn't about this library, and nothing here can catch it.
- **Bun: `bun build --outfile` ignores the output path when a sourcemap is
  requested.** This is [oven-sh/bun#19729](https://github.com/oven-sh/bun/issues/19729),
  open since Bun 1.2.12. A fix PR (#30884) was closed unmerged, and the
  fix is #41879 ("fixes #19729", with tests for `--outfile` × linked/external;
  open, awaiting review). We commented there on 2026-10-03 noting our
  workaround and that we'd drop it once the fix lands. We commented on 2026-10-02 confirming it on 1.4.2,
  and added a symptom the issue didn't record: with `--sourcemap=external`,
  nothing is written at all, and both commands exit 0. (An earlier note here
  called it "fixed upstream in Bun 1.4", which was wrong.) `pack` works around
  it by building the infer subpath with `--outdir=dist` (board: "Simplify
  `pack`", blocked on this).
