/**
 * String `format` predicates — the ONE source of truth shared by the
 * validator (`schema.ts`) and the inference sniffers (`infer.ts`). Keeping
 * them here (a tiny, dependency-free module) guarantees a sniffed format is
 * always a subset of the enforced one, so an inferred schema can never reject
 * its own sample — and keeps the `tosijs-schema/infer` subpath from dragging
 * in the validator.
 */
export declare const RX_EMOJI_ATOM = "\\p{Extended_Pictographic}";
/**
 * Did it throw because the stack was full? That says nothing about what was being
 * checked, so it must not count as a "no". (`InternalError: too much recursion`
 * is Firefox's.) Not a regular expression, which Node may not survive just then.
 */
export declare const outOfStack: (e: any) => boolean;
export declare const FORMAT_VALIDATORS: Record<string, (v: string) => boolean>;
/** the formats `validate` actually enforces (and thus that inference may emit) */
export declare const ENFORCED_FORMATS: ReadonlySet<string>;
