import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));

function fixture(t, versioned = true) {
  const root = mkdtempSync(join(tmpdir(), "harness-fixture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = (name) => join(root, name);
  const write = (name, value) => writeFileSync(file(name), JSON.stringify(value, null, 2) + "\n");
  const read = (name) => JSON.parse(readFileSync(file(name), "utf8"));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
  mkdirSync(file(".claude-plugin"));
  const plugin = { name: "example", version: "1.2.3" };
  const claude = versioned ? plugin : { name: plugin.name };
  write("package.json", {
    ...plugin,
    type: "module",
    exports: { "./server": "./server.js" },
    omp: {},
    harnessTooling: { claude: versioned ? "versioned" : "versionless", lockfile: versioned },
  });
  write("plugin.json", { ...plugin, $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json" });
  write(".claude-plugin/plugin.json", claude);
  write(".claude-plugin/marketplace.json", { plugins: [{ ...claude, source: "./" }] });
  if (versioned)
    write("package-lock.json", {
      ...plugin,
      packages: { "": plugin, "node_modules/other": { version: "1.2.3" } },
    });
  writeFileSync(file("server.js"), 'export default { id: "example", setup() {} };');
  return { root, file, read, write, run };
}

for (const versioned of [true, false]) {
  test("changes only release versions with Claude versioned = " + versioned, (t) => {
    const { run, read, file } = fixture(t, versioned);
    const check = run("check");
    assert.equal(check.status, 0, check.stderr);
    assert.equal(run("version", "v2").status, 2);
    assert.equal(read("package.json").version, "1.2.3");
    const result = run("version", "2.0.0");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /2\.0\.0/);
    assert.equal(read("package.json").version, "2.0.0");
    assert.equal(read("plugin.json").version, "2.0.0");
    assert.equal(read(".claude-plugin/plugin.json").version, versioned ? "2.0.0" : undefined);
    assert.equal(read(".claude-plugin/marketplace.json").plugins[0].version, versioned ? "2.0.0" : undefined);
    assert.equal(existsSync(file("package-lock.json")), versioned);
    if (versioned) {
      const lock = read("package-lock.json");
      assert.equal(lock.version, "2.0.0");
      assert.equal(lock.packages[""].version, "2.0.0");
      assert.equal(lock.packages["node_modules/other"].version, "1.2.3");
    }
    assert.equal(run("check").status, 0);
  });
}

test("reports drift and preflights every manifest before writing", (t) => {
  const { run, read, write, file } = fixture(t);
  const lock = read("package-lock.json");
  lock.packages[""].version = "1.2.4";
  write("package-lock.json", lock);
  assert.match(run("check").stderr, /package-lock.json/);
  rmSync(file("package-lock.json"));
  assert.equal(run("version", "2.0.0").status, 1);
  assert.equal(read("package.json").version, "1.2.3");
  assert.equal(read("plugin.json").version, "1.2.3");
});

test("rejects mismatched identities, unexpected Claude versions and unsafe Git install scripts", (t) => {
  const { run, write, read } = fixture(t, false);
  write(".claude-plugin/plugin.json", { name: "example", version: "1.2.3" });
  assert.match(run("check").stderr, /versionless/);
  write(".claude-plugin/plugin.json", { name: "example" });
  write(".claude-plugin/marketplace.json", { plugins: [{ name: "other", source: "./" }] });
  assert.match(run("version", "2.0.0").stderr, /marketplace.json/);
  write(".claude-plugin/marketplace.json", { plugins: [{ name: "example", source: "./" }] });
  write("package.json", { ...read("package.json"), scripts: { prepare: "exit 1" } });
  assert.match(run("check").stderr, /prepare/);
});

test("checks regular files for OpenCode and omp", (t) => {
  const { run, write, read } = fixture(t);
  const pkg = read("package.json");
  write("package.json", { ...pkg, omp: { extensions: ["./missing.js"] } });
  assert.match(run("check").stderr, /missing.js/);
  write("package.json", { ...pkg, exports: { "./server": "./" } });
  assert.equal(run("check").status, 1);
});

test("probes only packed files, cleans up and catches an omitted export", async (t) => {
  const { withPackedPlugin } = await import("harness-tooling/testing");
  const { root, write, read } = fixture(t);
  let scratch;
  await withPackedPlugin(root, async (packed) => {
    scratch = packed.scratch;
    assert.ok(packed.files.includes(".claude-plugin/plugin.json"));
    assert.deepEqual(await packed.probe("console.log(JSON.stringify([plugin.id, typeof plugin.setup]))"), [
      "example",
      "function",
    ]);
  });
  assert.ok(!existsSync(scratch));
  // A project-local TMPDIR must not turn the probe into a package self-import.
  const previous = process.env.TMPDIR;
  process.env.TMPDIR = root;
  t.after(() => {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  });
  write("package.json", { ...read("package.json"), files: ["plugin.json"] });
  await assert.rejects(
    withPackedPlugin(root, (packed) => packed.probe("console.log(1)")),
    /server.js/,
  );
});

test("bundles command entries and checks freshness without overwriting", async (t) => {
  const { bundle } = await import("harness-tooling/bundle");
  const { root, file } = fixture(t);
  const entries = [{ entry: "server.js", output: "dist/command.mjs", command: true }];
  const run = (mode) => bundle(build, pathToFileURL(root + "/"), entries, mode);
  await assert.rejects(run("check"), /command.mjs is stale/);
  await run("write");
  const original = readFileSync(file("dist/command.mjs"), "utf8");
  assert.match(original, /^#!\/usr\/bin\/env node/);
  await run("check");
  writeFileSync(file("server.js"), "export const changed = true;");
  await assert.rejects(run("check"), /command.mjs is stale/);
  assert.equal(readFileSync(file("dist/command.mjs"), "utf8"), original);
});

test("CLI separates help, usage failures and manifest errors", (t) => {
  const { run, read, write } = fixture(t);
  const help = run("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /version X.Y.Z/);
  assert.equal(run("version", "1.0.0", "extra").status, 2);
  const manifest = read("plugin.json");
  delete manifest.version;
  write("plugin.json", manifest);
  const result = run("check");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /plugin.json/);
  assert.equal(result.stdout, "");
});
