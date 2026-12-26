/**
 * Pack a trusted local plugin and run the callback against its files alone.
 * probe executes the caller's JS with the default server export bound to
 * plugin, in a fresh Node process. Print one JSON value for the result.
 * @template T
 * @param {string} root
 * @param {(packed: { scratch: string, installed: string, files: string[], probe: (code: string) => Promise<unknown> }) => Promise<T>} use
 * @returns {Promise<T>}
 */
export function withPackedPlugin<T>(root: string, use: (packed: {
    scratch: string;
    installed: string;
    files: string[];
    probe: (code: string) => Promise<unknown>;
}) => Promise<T>): Promise<T>;
