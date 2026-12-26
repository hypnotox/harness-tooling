/** @typedef {"write" | "check"} Mode */
/**
 * Write generated content or check it without modifying the checkout.
 * @param {URL} root Directory URL
 * @param {string} output
 * @param {string} fresh
 * @param {Mode} mode
 */
export function updateBundle(root: URL, output: string, fresh: string, mode: Mode): Promise<void>;
/**
 * Build committed Node ESM entries with the consumer's pinned esbuild.
 * @param {typeof import("esbuild").build} build
 * @param {URL} root Directory URL
 * @param {readonly {entry: string, output: string, command?: boolean, sourceLabel?: string}[]} entries
 * @param {Mode} mode
 */
export function bundle(build: typeof import("esbuild").build, root: URL, entries: readonly {
    entry: string;
    output: string;
    command?: boolean;
    sourceLabel?: string;
}[], mode: Mode): Promise<void>;
export type Mode = "write" | "check";
