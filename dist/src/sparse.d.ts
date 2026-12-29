/**
 * Reading arrays that are nearly all holes. Shared by `./schema` (validate and
 * filter) and `./infer`, and tiny, so the `/infer` subpath stays small. Don't
 * write this check again elsewhere: each new version of it has forgotten a case
 * that then took gigabytes (1.16.1 and 1.16.4 reviews).
 */
export declare const FIRST_ASK = 100;
export declare const heldIndexes: (v: any[], at: number, held: number, list?: (o: any) => string[]) => number[] | undefined;
