import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));

function repository(t) {
  const root = mkdtempSync(join(tmpdir(), "harness-fixture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = (name) => join(root, name);
  const write = (name, value) => writeFileSync(file(name), JSON.stringify(value, null, 2) + "\n");
  const contents = (name) => readFileSync(file(name), "utf8");
  const read = (name) => JSON.parse(contents(name));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
  return { root, file, read, write, contents, run };
}

function fixture(t, versioned = true) {
  const repo = repository(t);
  const { file, write } = repo;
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
  return repo;
}

for (const versioned of [true, false]) {
  test("changes only release versions with Claude versioned = " + versioned, (t) => {
    const { run, read, file, contents } = fixture(t, versioned);
    const claude = ".claude-plugin/plugin.json";
    const compact = JSON.stringify(read(claude));
    if (!versioned) writeFileSync(file(claude), compact);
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
    } else {
      assert.equal(contents(claude), compact);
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

function explicitFixture(t) {
  const repo = repository(t);
  const { file, write } = repo;
  const plugin = { name: "example", version: "1.2.3" };
  mkdirSync(file("nested"));
  write("package.json", {
    ...plugin,
    harnessTooling: {
      lockfile: false,
      manifests: ["nested/release.json", { path: "other.json", name: "@example/other" }],
    },
  });
  writeFileSync(file("nested/release.json"), JSON.stringify(plugin));
  write("other.json", { ...plugin, name: "@example/other", dependencies: { example: "1.2.3" } });
  return repo;
}

test("explicit manifests check and update just the listed releases and root versions", (t) => {
  const { run, read, write, contents, file } = explicitFixture(t);
  const pkg = read("package.json");
  pkg.harnessTooling.lockfile = true;
  write("package.json", pkg);
  const root = { name: pkg.name, version: pkg.version };
  write("package-lock.json", { ...root, packages: { "": root, "node_modules/example": root } });
  writeFileSync(file("plugin.json"), '{"name":"unrelated"}');
  const compact = contents("nested/release.json");

  for (const args of [["check"], ["version", "1.2.3"]]) {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Checked example 1\.2\.3 \(4 manifests\)/);
    assert.equal(contents("nested/release.json"), compact);
  }

  const result = run("version", "2.0.0");
  assert.equal(result.status, 0, result.stderr);
  for (const path of ["package.json", "nested/release.json", "other.json", "package-lock.json"]) {
    assert.ok(result.stdout.includes(path));
    assert.equal(read(path).version, "2.0.0");
  }
  assert.equal(read("package-lock.json").packages[""].version, "2.0.0");
  assert.equal(read("package-lock.json").packages["node_modules/example"].version, "1.2.3");
  assert.equal(read("other.json").dependencies.example, "1.2.3");
  assert.equal(contents("plugin.json"), '{"name":"unrelated"}');
  assert.equal(run("check").status, 0);
});

test("explicit manifests preflight every name and version before writing", (t) => {
  const { run, read, write, contents } = explicitFixture(t);
  const other = read("other.json");
  for (const change of [{ name: "example" }, { version: "1.2.4" }, { version: undefined }]) {
    write("other.json", { ...other, ...change });
    const files = ["package.json", "nested/release.json", "other.json"];
    const before = files.map(contents);
    for (const args of [["check"], ["version", "2.0.0"]]) {
      const result = run(...args);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /other\.json/);
      assert.equal(result.stdout, "");
      assert.deepEqual(files.map(contents), before);
    }
  }
  write("other.json", other);
  write("nested/release.json", other);
  assert.match(run("check").stderr, /nested\/release\.json.*name/);
});

test("explicit manifests keep Git install checks and validate entry files when declared", (t) => {
  const { run, read, write } = explicitFixture(t);
  const pkg = read("package.json");
  assert.equal(run("check").status, 0);
  write("package.json", { ...pkg, scripts: { prepare: "exit 1" } });
  assert.match(run("check").stderr, /prepare/);
  write("package.json", { ...pkg, exports: { "./server": "./absent.js" } });
  assert.match(run("check").stderr, /absent\.js/);
  write("package.json", { ...pkg, omp: { extensions: ["./missing.js"] } });
  assert.match(run("check").stderr, /missing\.js/);
});

test("explicit manifests reject ambiguous settings and invalid or repeated paths", (t) => {
  const { run, file, read, write } = explicitFixture(t);
  const pkg = read("package.json");
  const path = "nested/release.json";
  symlinkSync(file(path), file("alias.json"));
  for (const [config, diagnostic] of [
    [{ claude: "versioned", manifests: [path] }, /claude.*manifests|manifests.*claude/],
    [{ manifests: [] }, /manifests/],
    [{ manifests: path }, /manifests/],
    [{ manifests: [null] }, /manifests/],
    [{ manifests: [{ path, name: "" }] }, /name/],
    [{ manifests: ["nested/release.txt"] }, /manifests\[0\].*release\.txt/],
    [{ manifests: [file(path)] }, /manifests\[0\].*release\.json/],
    [{ manifests: ["../elsewhere.json"] }, /manifests\[0\].*elsewhere\.json/],
    [{ manifests: ["./package.json"] }, /package\.json/],
    [{ manifests: ["package-lock.json"] }, /package-lock\.json.*harnessTooling\.lockfile/],
    [{ manifests: [path, "./" + path] }, /release\.json/],
    [{ manifests: [path, "alias.json"] }, /alias\.json/],
  ]) {
    write("package.json", { ...pkg, harnessTooling: { lockfile: false, ...config } });
    const result = run("version", "2.0.0");
    assert.equal(result.status, 1, JSON.stringify(config));
    assert.match(result.stderr, diagnostic);
    assert.equal(read("package.json").version, "1.2.3");
  }
});

test("a symlink cannot direct release writes outside the repository", (t) => {
  const { run, file, read } = explicitFixture(t);
  const outside = explicitFixture(t);
  rmSync(file("other.json"));
  symlinkSync(outside.file("other.json"), file("other.json"));
  const result = run("version", "2.0.0");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /other\.json/);
  assert.equal(read("package.json").version, "1.2.3");
  assert.equal(outside.read("other.json").version, "1.2.3");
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
  assert.match(help.stdout, /claude/);
  assert.match(help.stdout, /\{path, name\}/);
  assert.equal(run("version", "1.0.0", "extra").status, 2);
  const manifest = read("plugin.json");
  delete manifest.version;
  write("plugin.json", manifest);
  const result = run("check");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /plugin.json/);
  assert.equal(result.stdout, "");
});
