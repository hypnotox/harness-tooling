# harness-tooling

Development tools for multi-harness plugins that ship ready to run from Git.
Install a commit of this repository as a dev dependency. Contributors need
Node.js 22.18 or later, npm and tar. The plugin runs without this package.

## Check and update a release

For a single plugin at the repository root, add the following fields to
`package.json`, merging the scripts with your existing ones.

```json
{
  "harnessTooling": { "claude": "versioned", "lockfile": true },
  "scripts": {
    "check:manifests": "harness-tooling check",
    "set-version": "harness-tooling version"
  }
}
```

Run `npm run check:manifests` in CI. It checks the package name and version
against the Agent Plugins 1.0.0 manifest, the Claude plugin and its single
local marketplace entry. It also checks the OpenCode server and declared omp
extension files and rejects scripts that would require Git install preparation.

Set `claude` to `"versionless"` to require both Claude version fields to stay
absent. Set `lockfile` to `false` for repositories without a package lock.
Otherwise both the lockfile version and its root package version must match.

Run `npm run set-version -- 1.2.3` from a consistent checkout. It checks all
inputs before writing, prints each updated file and leaves dependencies alone.
It writes two-space JSON. On a filesystem error, review the reported writes
and restore consistency before retrying. Rebuild any bundle that embeds the
version. Commits, tags and publication stay with the plugin.

## Build committed bundles

Install and pin esbuild in the consuming plugin. In `scripts/bundle.ts` use

```ts
import { build } from "esbuild";
import { bundle } from "harness-tooling/bundle";

await bundle(build, new URL("..", import.meta.url), [
  { entry: "src/hook.ts", output: "dist/hook.mjs" },
], process.argv.includes("--check") ? "check" : "write");
```

The output is Node 22 ESM. Set `command: true` for a Node shebang.
`updateBundle(root, output, text, mode)` applies the same write or read-only
freshness check to other generated files.

## Test what ships

```js
import assert from "node:assert/strict";
import { withPackedPlugin } from "harness-tooling/testing";

await withPackedPlugin(process.cwd(), async ({ files, probe }) => {
  assert.ok(files.includes("plugin.json"));
  const id = await probe("console.log(JSON.stringify(plugin.id))");
  assert.equal(id, "my-plugin");
});
```

The callback gets a temporary `scratch` directory, the `installed` path under
its `node_modules`, and sorted file paths relative to that package. The helper
packs the local checkout with scripts disabled and extracts the archive without
installing dependencies. Each probe imports the package's public `/server`
export in a fresh Node process. Print a single JSON value. Use trusted code
only. The helper removes the directory when the callback settles.

## Development

Run `npm ci` and `npm run check`. After changing the JavaScript API, run
`npm run types` and commit the generated declarations in `types/` so Git
consumers can type-check with lifecycle scripts disabled.

Licensed under [AGPL-3.0-only](LICENSE). The bundler was adapted from
[paseo-plugin-core](https://github.com/hypnotox/paseo-plugin-core).
