#!/usr/bin/env node
import { release, stable } from "./manifests.js";

const help = `Run from the repository root with harnessTooling configured in package.json.

  harness-tooling check            Check manifests, versions and entry files
  harness-tooling version X.Y.Z    Update release fields, including any configured lockfile

Set lockfile to true or false and choose one layout.
  claude       "versioned" or "versionless" for a single root plugin
  manifests    Nonempty list of relative .json paths or {path, name} entries
               for manifests whose name differs from the root package

The root package sets the version. All checks run before any JSON writes.
Rebuild any versioned bundles afterwards.
No commits or tags are created.`;

const args = process.argv.slice(2);
const [command, version] = args;
if (args.length === 1 && (command === "--help" || command === "-h")) {
  console.log(help);
} else if (
  (command === "check" && args.length === 1) ||
  (command === "version" && args.length === 2 && version && stable.test(version))
) {
  try {
    release(version);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
} else {
  console.error(help);
  process.exitCode = 2;
}
