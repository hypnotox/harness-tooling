#!/usr/bin/env node
import { release, stable } from "./manifests.js";

const help = `Run from the plugin root with harnessTooling configured in package.json.

  harness-tooling check            Check manifests, versions and entry files
  harness-tooling version X.Y.Z    Update release fields, including any configured lockfile

Version writes JSON files only. Rebuild any versioned bundles afterwards.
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
