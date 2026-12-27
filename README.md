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

The `claude` layout checks the Agent Plugins 1.0.0 manifest, the Claude
plugin and its single local marketplace entry against the root package. It
requires the OpenCode server export and an `omp` object. Set `claude` to
`"versionless"` to require both Claude version fields to stay absent.

For a different layout, keep the same scripts and replace `claude` with
`manifests`. List the additional files that share the root package version.

```json
{
  "harnessTooling": {
    "lockfile": true,
    "manifests": [
      "plugins/main/plugin.json",
      { "path": "packages/helper/package.json", "name": "@example/helper" }
    ]
  }
}
```

Choose exactly one of `claude` and `manifests`. List at least one file in
`manifests`, using distinct repository-relative `.json` paths with forward
slashes. Each file needs a top-level `version` and `name`. A path alone
expects the root package name. Use an object with `path` and `name` for a
different name. Leave out versionless files, the root `package.json` and the
lockfile.

Run `npm run check:manifests` in CI. Both layouts check declared OpenCode
`./server` and `omp.extensions` files in the root package and reject scripts
that would require Git install preparation. Set `lockfile` to `false` for
repositories without a package lock. With `true`, both the lockfile version
and its root package version must match `package.json`.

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
