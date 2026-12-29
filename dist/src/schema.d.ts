import { ENFORCED_FORMATS } from './formats.js';
export { ENFORCED_FORMATS };
/**
 * Brand carried by every builder (`create` below). `Symbol.for`, so builders
 * from two installed copies of tosijs-schema recognise each other. Wire data
 * cannot forge it: JSON has no symbols, and `JSON.stringify` drops it.
 */
export declare const BUILDER: symbol;
/**
 * Is `x` a builder? A FACT, not a guess: the brand, or — for builders made by
 * a pre-1.12 copy that predates the brand — a callable `validate` beside
 * `schema`. Neither can arrive over the wire (JSON carries no symbols and no
 * functions), which is the property that matters.
 */
export declare const isBuilder: (x: any) => boolean;
export type Infer<S> = S extends {
    _type: infer T;
} ? T : never;
export interface JSONSchema {
    type?: string | string[];
    properties?: Record<string, JSONSchema>;
    additionalProperties?: boolean | JSONSchema;
    items?: JSONSchema;
    /** typed for interop but NOT enforced by validate (agentContract refuses it) */
    prefixItems?: JSONSchema[];
    required?: string[];
    enum?: readonly unknown[];
    const?: unknown;
    anyOf?: JSONSchema[];
    allOf?: JSONSchema[];
    oneOf?: JSONSchema[];
    not?: JSONSchema;
    minimum?: number;
    maximum?: number;
    exclusiveMinimum?: number;
    exclusiveMaximum?: number;
    multipleOf?: number;
    minLength?: number;
    maxLength?: number;
    pattern?: string;
    format?: string;
    minItems?: number;
    maxItems?: number;
    minProperties?: number;
    maxProperties?: number;
    title?: string;
    description?: string;
    default?: unknown;
    examples?: unknown[];
    $ref?: string;
    $defs?: Record<string, JSONSchema>;
    $schema?: string;
    /**
     * Computational validation (progressive enhancement). The value is the
     * *source* of a predicate (conceptually: takes the value at this node,
     * returns boolean) — the "computational half" plain JSON Schema can't
     * express (open value grammars, recursive structure). Opaque here: the
     * registered evaluator reads it. The canonical format is tjs-lang's
     * docs/predicate-source-format.md: one arrow function, or a cluster of
     * function declarations whose last one is the entry.
     *
     * A naive validator ignores this keyword and checks only the structural part.
     * A predicate-aware one runs it — but only when an evaluator has been
     * registered via {@link setPredicateEvaluator}, so this library stays zero-dep
     * (the predicate engine lives in the consumer, e.g. `tjs-lang`).
     *
     * A predicate runs last, only on a value that already matches the node's
     * other keywords, and never on `null`/`undefined` (those are settled by
     * `type` first) — encode null-handling in the type, not the predicate.
     *
     * It is CODE. An evaluator should run only sources the host trusts
     * (`trustPredicate(source)` in tjs-lang), never one that arrived as data.
     */
    $predicate?: string;
    /**
     * Values this schema must REFUSE (convention, paired with the standard
     * `examples` keyword): a gate that never says no isn't a gate. Exercised by
     * {@link checkExamples} and by contract harnesses (e.g. tosijs's
     * `exerciseContract`). Like all unknown `$`-prefixed keys, ignored by
     * {@link validate}.
     */
    $counterexamples?: unknown[];
    /**
     * Marks a schema as OBSERVED (derived by {@link inferSchema} from a sample)
     * rather than AUTHORED — so a reader can tell "a sample looked like this"
     * from "someone promised this". A pure annotation: ignored by
     * {@link validate}, allowed through `agentContract`.
     */
    $inferred?: boolean;
    [key: `x-${string}`]: unknown;
    [key: `$${string}`]: unknown;
}
/**
 * Evaluates a `$predicate` source against a value. Registered by a consumer that
 * has a predicate engine (e.g. `tjs-lang`'s `createPredicateEvaluator()`), so
 * this library carries no such dependency. Must fail closed (return `false`) on
 * an unverifiable/unsafe source rather than throw. Only `true` accepts.
 *
 * An evaluator that can't judge a value MUST also say so, by setting
 * `scope.refused` ({@link PredicateScope}): a bare `false` reads as "the
 * predicate ran and said no", which a `oneOf` takes as a branch that did not
 * match.
 */
export type PredicateEvaluator = (source: string, value: unknown, scope?: PredicateScope) => boolean;
/**
 * One object per top-level validation, handed to every evaluator call that
 * validation makes, its union branches included. An evaluator may keep in it
 * (or keyed by it) whatever it prepared, and sets `refused` to a reason when it
 * did not judge the value. That is an answer about the whole validation, which
 * is then false, and not about one branch of a union: `onError` gets
 * `Not judged by its $predicate: <reason>` at the node, or at the outermost
 * union when the node is inside a branch.
 *
 * {@link filter} runs several validations (each branch trial has its own
 * stripped candidate), so each has its own scope. It returns an `Error` when
 * the branch it would strip against was not judged.
 */
export interface PredicateScope {
    refused?: string;
}
/**
 * Register (or clear, with `null`) the evaluator used for the `$predicate`
 * keyword. Until one is set, `$predicate` is ignored and validation is purely
 * structural (progressive enhancement). Returns the previous evaluator.
 */
export declare function setPredicateEvaluator(fn: PredicateEvaluator | null): PredicateEvaluator | null;
/** The currently-registered `$predicate` evaluator, if any. */
export declare function getPredicateEvaluator(): PredicateEvaluator | null;
export type OptionalKeys<T> = {
    [K in keyof T]-?: undefined extends T[K] ? K : never;
}[keyof T];
export type RequiredKeys<T> = {
    [K in keyof T]-?: undefined extends T[K] ? never : K;
}[keyof T];
export type SmartObject<T> = {
    [K in OptionalKeys<T>]?: T[K];
} & {
    [K in RequiredKeys<T>]: T[K];
} extends infer O ? {
    [K in keyof O]: O[K];
} : never;
export interface Base<T> {
    schema: JSONSchema;
    _type: T;
    get optional(): Base<T | undefined>;
    validate(val: any, opts?: ValidateOptions | ErrorHandler): boolean;
    title(t: string): Base<T>;
    describe(d: string): Base<T>;
    default(v: T): Base<T>;
    meta(m: Record<string, any>): Base<T>;
}
export interface Str<T = string> extends Base<T> {
    title(t: string): Str<T>;
    describe(d: string): Str<T>;
    default(v: T): Str<T>;
    meta(m: Record<string, any>): Str<T>;
    min(len: number): Str<T>;
    max(len: number): Str<T>;
    pattern(r: RegExp | string): Str<T>;
    get email(): Str<T>;
    get uuid(): Str<T>;
    get ipv4(): Str<T>;
    get url(): Str<T>;
    get datetime(): Str<T>;
    get date(): Str<T>;
    get emoji(): Str<T>;
}
export interface Num<T = number> extends Base<T> {
    title(t: string): Num<T>;
    describe(d: string): Num<T>;
    default(v: T): Num<T>;
    meta(m: Record<string, any>): Num<T>;
    min(val: number): Num<T>;
    max(val: number): Num<T>;
    step(val: number): Num<T>;
    get int(): Num<T>;
}
export interface Arr<T> extends Base<T> {
    title(t: string): Arr<T>;
    describe(d: string): Arr<T>;
    default(v: T): Arr<T>;
    meta(m: Record<string, any>): Arr<T>;
    min(count: number): Arr<T>;
    max(count: number): Arr<T>;
}
export interface Obj<T> extends Base<T> {
    title(t: string): Obj<T>;
    describe(d: string): Obj<T>;
    default(v: T): Obj<T>;
    meta(m: Record<string, any>): Obj<T>;
    min(count: number): Obj<T>;
    max(count: number): Obj<T>;
    /** keep the declared fields, admit unknown ones (`additionalProperties: true`) */
    get open(): Obj<T>;
}
declare const methods: {
    readonly email: Str;
    readonly uuid: Str;
    readonly ipv4: Str;
    readonly url: Str;
    readonly datetime: Str;
    readonly date: Str;
    readonly emoji: Str;
    readonly null: Base<null>;
    readonly undefined: Base<undefined>;
    readonly any: Base<any>;
    pattern: (r: RegExp | string) => Str;
    union: <T extends Base<any>[]>(schemas: T) => Base<Infer<T[number]>>;
    enum: <T extends string | number>(vals: T[]) => Base<T>;
    const: <T extends string | number | boolean | null>(val: T) => Base<T>;
    array: <T>(items: Base<T>) => Arr<T[]>;
    tuple: <T extends readonly [Base<any>, ...Base<any>[]]>(items: T) => Base<{ [K in keyof T]: T[K] extends Base<infer U> ? U : never; }>;
    object: <P extends Record<string, Base<any>>>(props: P, options?: {
        additionalProperties?: boolean;
    }) => Obj<SmartObject<{ [K in keyof P]: Infer<P[K]>; }>>;
    record: <T>(value: Base<T>) => Obj<Record<string, T>>;
    /**
     * @deprecated Legacy: samples only the first array element and closes
     * objects (`additionalProperties: false`). Use `inferSchema` (from
     * `tosijs-schema` / `tosijs-schema/infer`), which unifies across every
     * element and leaves objects open.
     */
    infer: (value: any) => Base<any>;
};
type TinySchema = typeof methods & {
    string: Str;
    number: Num;
    integer: Num;
    boolean: Base<boolean>;
    null: Base<null>;
    undefined: Base<undefined>;
    any: Base<any>;
};
export declare const s: TinySchema;
/**
 * Resolve what `validate` / `filter` / `M.func` were handed into a schema.
 *
 * Three shapes reach here: a builder, a plain schema, and a non-builder object
 * carrying a `schema` key. The third is genuinely AMBIGUOUS — a wrapper
 * (`{ name, strict, schema }`, the OpenAI `json_schema` envelope) and a plain
 * schema with a stray `schema` key cannot be told apart by inspection. Until
 * 1.12.0 it was unwrapped (`x?.schema ?? x`), so `{ type:'object',
 * required:['a'], schema:true }` validated EVERYTHING; v1.11.0's attempts to
 * discriminate by keyword shape each turned some legitimate wrapper into an
 * accept-all instead. So we stop guessing: builders unwrap, everything else
 * is used as-is, and the ambiguous shape returns an opaque internal sentinel
 * (never a schema), which every caller refuses (fail closed). If you call
 * `unwrap` yourself, guard with `isBuilder` first or pass the schema itself. Never throws — an
 * object whose property access throws is treated as ambiguous.
 *
 * Exported so `validate`, `filter` and `M.func` cannot drift apart.
 */
export declare const unwrap: (x: any) => any;
/** Enable/disable tosijs-schema's runtime cost warnings (default on). Process-global. */
export declare function setWarnings(on: boolean): void;
/**
 * Every keyword `validate`'s walk actually reads. Lives beside the walk so
 * the two cannot drift silently — `agentContract` refuses any schema key
 * outside this set (plus annotations and `x-*`) at construction, which is
 * what keeps typos and unimplemented keywords from shipping as advertised
 * constraints that enforce nothing.
 */
export declare const ENFORCED_KEYWORDS: ReadonlySet<string>;
export type ErrorHandler = (path: string, msg: string) => void;
export interface ValidateOptions {
    onError?: ErrorHandler;
    /**
     * Defaults to `true`: every item is checked. `false` SAMPLES an array or
     * dictionary of 194+ items (97-145 of them), so most single bad items
     * pass. Only for large data you already trust. Nothing but `false` samples.
     */
    strict?: boolean;
    /** @deprecated Use `strict` instead. */
    fullScan?: boolean;
    /** See {@link Budget}. Running out answers `false`. */
    budget?: Budget;
}
/**
 * How much work one call may do, in steps: about one value put to one schema
 * node, 5 to 40 ns. A call that runs out FAILS, whatever it had found so far.
 *
 * Unset, a call may take 100 million steps (up to a few seconds), and 2,000 more
 * for every value in the data, so large ordinary data passes. Set a fixed number
 * for a schema or data from a stranger; `Infinity` is no limit.
 *
 * It can't stop a `pattern` that backtracks, or a `$predicate` once it runs.
 */
export type Budget = number;
/**
 * Does `val` satisfy the schema (a builder, or plain JSON Schema)? Never
 * throws on a well-formed schema.
 *
 * Checks every item, so it takes time proportional to the data.
 * `{ strict: false }` samples large arrays and dictionaries instead; see
 * {@link ValidateOptions}.
 * (Through 1.15.0 sampling was the default.)
 *
 * Keywords outside `ENFORCED_KEYWORDS` are ignored; `unenforcedKeywords(schema)`
 * lists the ones a schema uses.
 */
export declare function validate(val: any, builderOrSchema: Base<any> | Record<string, any> | boolean, opts?: ValidateOptions | ErrorHandler): boolean;
export interface FilterOptions {
    onError?: ErrorHandler;
    /**
     * Defaults to `true`: every item is checked. `false` SAMPLES an array or
     * dictionary of 194+ items (97-145 of them), so most single bad items
     * pass, and a union branch chosen from the sample can shed keys that other rows
     * need. Only for large data you already trust. Nothing but `false` samples.
     */
    strict?: boolean;
    /** @deprecated Use `strict` instead. */
    fullScan?: boolean;
    /** See {@link Budget}. Running out answers an `Error`. */
    budget?: Budget;
    /**
     * Strip without validating the result. Best-effort: where no union branch
     * fits, that part comes back with only the keys a sibling
     * `additionalProperties: false` forbids dropped, and nothing says so (without
     * this flag the same case is an Error). Validate the result yourself if it matters.
     */
    skipValidation?: boolean;
}
/**
 * Strip what the schema doesn't allow, then validate the result: the stripped
 * data, or an `Error`. The validation checks every item, as `validate` does;
 * `{ strict: false }` samples large collections instead.
 */
export declare function filter(data: any, builderOrSchema: Base<any> | Record<string, any> | boolean, opts?: FilterOptions | ErrorHandler): any;
export declare function diff(a: any, b: any): any;
