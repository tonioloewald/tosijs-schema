export declare const RAN_OUT = "ran out of its work budget";
/** Every `catch` between `work` and `open` must rethrow this. */
export declare const OUT: Error;
export interface Interrupted {
    left: number;
    source: any;
    counter: Generator<number, number> | undefined;
    used: Compiled | undefined;
}
/**
 * Start a call's own budget: a fixed number of steps, or the built-in one, which
 * grows with `data`. Give what it returns to `close`. Neither calls anything, so
 * neither can stop halfway when the stack is nearly full.
 */
export declare const open: (data: any, budget: number | undefined) => Interrupted | undefined;
/** End it, whatever happened (`finally`), and go on with the one it interrupted. */
export declare const close: (outer: Interrupted | undefined) => void;
export declare const work: (steps: number) => void;
/** `Object.keys`, counted. Ask it before copying an object with `...`, which is slow in the same way as `ownKeys`. */
export declare const keysOf: (o: any) => string[];
/**
 * Own string keys of a DATA value, including NON-ENUMERABLE ones, counted.
 *
 * `for..in` + `hasOwn` sees only *enumerable* own properties, so a
 * non-enumerable own property was invisible to `additionalProperties: false`
 * (it passed as though absent), invisible to `additionalProperties: <schema>`
 * (never validated against anything), and uncounted by `min/maxProperties`.
 * That is a fail-open: the check returned `true` having not looked.
 * `JSON.parse` never produces such a property, but a live JS object can, and
 * `agentContract` judges live objects (`proposal.proposed`), which is where it
 * mattered. Prototype keys stay excluded.
 */
export declare const ownKeys: (o: any) => string[];
/**
 * On Node, `getOwnPropertyNames` and `{ ...copies }` take quadratic time over
 * number keys that share a hash, and a sender can choose such keys: 0.8 s for
 * 16,000. Charge for every pair that meets, so a message can't hold many such
 * objects. `ownKeys` does it after the listing, so it can't stop a single huge
 * one: that takes a listing by `Object.keys` first, and slowed 20,000 ordinary rows keyed by id by 33% on
 * Node and 59% on Bun (board #6104).
 *
 * Only an array index is hashed as a number: `2026-01-01` and `3fa9` are text.
 */
export declare const chargeCollisions: (keys: ArrayLike<string | number>) => void;
export declare const hashOf: (n: number) => number;
/** `a === b`, counted: two long strings of one length are compared character by character. */
export declare const same: (a: any, b: any) => boolean;
/** `list.includes(v)`, counted. */
export declare const listed: (list: any[], v: any) => boolean;
/**
 * A number that a schema gives as a limit. JSON can put a list there, and
 * comparing with one writes it out as text, for every value. So a list or an
 * object gives `refuse`, the limit that nothing meets. A string still counts as
 * its number.
 */
export declare const limit: (x: any, refuse: number) => number;
/** what a throw costs, in steps: 2 to 8 us on Node, ten times less on Bun */
export declare const THROWN = 200;
interface Compiled {
    plain: Map<string, RegExp>;
    emoji: Map<string, RegExp>;
    size: number;
}
/**
 * Does the pattern match? `null`: it isn't a valid regular expression, and only
 * that. A pattern that the engine can't compile or run, because it is too large
 * or the stack is nearly full, ends the whole call as running out of budget
 * does. Were it only a failure here, a `oneOf` could accept what matches two of
 * its branches, and each value would compile it again.
 */
export declare const matches: (pattern: unknown, emoji: boolean, v: string) => boolean | null;
export {};
