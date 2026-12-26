/**
 * Check every release location before the first write. The package owns the
 * version, while the plugin declares which other manifests should carry it.
 * @param {string | undefined} next
 */
export function release(next: string | undefined): void;
export const stable: RegExp;
