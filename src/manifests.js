import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, normalize, relative, sep, win32 } from "node:path";

export const stable = /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/;

/**
 * @param {unknown} value
 * @param {string} location
 * @returns {Record<string, unknown>}
 */
function object(value, location) {
  assert(value && typeof value === "object" && !Array.isArray(value), `${location} must be an object`);
  return /** @type {Record<string, unknown>} */ (value);
}

/** @param {unknown} path */
function entry(path) {
  assert(
    typeof path === "string" && path.startsWith("./") && !path.split("/").includes(".."),
    `Expected a relative package entry, got ${path}`,
  );
  assert(statSync(path).isFile(), `Expected a file at ${path}`);
}

/**
 * @param {Record<string, unknown>} pkg
 * @param {boolean} requireEntries
 */
function checkEntries(pkg, requireEntries) {
  const scripts = object(pkg.scripts ?? {}, "package.json scripts");
  for (const key of [
    "build",
    "preinstall",
    "install",
    "postinstall",
    "prepublish",
    "prepare",
    "prepack",
    "postpack",
  ]) {
    assert(!(key in scripts), `package.json scripts.${key} is incompatible with build-free Git installs`);
  }
  const exports = pkg.exports;
  if (requireEntries || (exports && typeof exports === "object" && "./server" in exports)) {
    entry(object(exports, "package.json exports")["./server"]);
  }
  if (!requireEntries && !("omp" in pkg)) return;
  const omp = object(pkg.omp, "package.json omp");
  if ("extensions" in omp) {
    assert(Array.isArray(omp.extensions) && omp.extensions.length, "Expected omp.extensions to list files");
    omp.extensions.forEach(entry);
  }
}

/**
 * @param {unknown} manifests
 * @param {string} defaultName
 */
function manifestList(manifests, defaultName) {
  assert(Array.isArray(manifests) && manifests.length, "Set harnessTooling.manifests to a nonempty array");
  /** @type {unknown[]} */
  const items = manifests;
  return items.map((item, index) => {
    const location = `harnessTooling.manifests[${index}]`;
    const { path, name } =
      typeof item === "string" ? { path: item, name: defaultName } : object(item, location);
    assert(
      typeof path === "string" &&
        path.endsWith(".json") &&
        !win32.parse(path).root &&
        !path.includes("\\") &&
        !path.split("/").includes(".."),
      `${location} must specify a repository-relative .json path, got ${JSON.stringify(path)}`,
    );
    assert(typeof name === "string" && name.trim(), `${location} needs a name for ${path}`);
    assert(normalize(path) !== "package-lock.json", `Configure ${path} with harnessTooling.lockfile`);
    return { path, name };
  });
}

/**
 * Check every release location before the first write. The package owns the
 * version, while the plugin declares which other manifests should carry it.
 * @param {string | undefined} next
 */
export function release(next) {
  const repository = realpathSync(".");
  /** @type {Map<string, string>} */
  const checked = new Map();
  /** @param {string} file */
  function read(file) {
    const path = relative(repository, realpathSync(file));
    assert(!isAbsolute(path) && path.split(sep)[0] !== "..", `${file} resolves outside the repository`);
    const stat = statSync(file, { bigint: true });
    assert(stat.isFile(), `Expected a file at ${file}`);
    const id = `${stat.dev}:${stat.ino}`;
    assert(!checked.has(id), `${file} duplicates ${checked.get(id)}`);
    checked.set(id, file);

    const contents = readFileSync(file, "utf8");
    try {
      return object(JSON.parse(contents), file);
    } catch (error) {
      throw new Error(`${file}: ${error}`);
    }
  }

  /** @type {Map<string, Record<string, unknown>>} */
  const documents = new Map();
  /** @param {string} file */
  function loadVersioned(file) {
    const doc = read(file);
    documents.set(file, doc);
    return doc;
  }

  const pkg = loadVersioned("package.json");
  const { name, version } = pkg;
  assert(typeof name === "string" && name, "Missing package.json name");
  assert(typeof version === "string" && stable.test(version), "Expected package.json version X.Y.Z");
  const config = object(pkg.harnessTooling, "package.json harnessTooling");
  const { claude, manifests } = config;
  assert(
    ("claude" in config) !== ("manifests" in config),
    "Set exactly one of harnessTooling.claude or harnessTooling.manifests",
  );
  assert(typeof config.lockfile === "boolean", "Set harnessTooling.lockfile to true or false");
  checkEntries(pkg, manifests === undefined);

  const targets = new Map([["package.json", pkg]]);
  if (manifests !== undefined) {
    for (const { path, name: expected } of manifestList(manifests, name)) {
      const doc = loadVersioned(path);
      assert.equal(doc.name, expected, `${path} name must be ${expected}`);
      targets.set(path, doc);
    }
  } else {
    assert(
      claude === "versioned" || claude === "versionless",
      "Set harnessTooling.claude to versioned or versionless",
    );
    const plugin = loadVersioned("plugin.json");
    assert.equal(plugin.name, name, "plugin.json name must match package.json");
    assert.equal(
      plugin.$schema,
      "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
      "Expected Agent Plugins 1.0.0 in plugin.json",
    );
    targets.set("plugin.json", plugin);

    const loadClaude = claude === "versioned" ? loadVersioned : read;
    const manifest = loadClaude(".claude-plugin/plugin.json");
    assert.equal(manifest.name, name, ".claude-plugin/plugin.json name must match package.json");
    const market = loadClaude(".claude-plugin/marketplace.json");
    assert(
      Array.isArray(market.plugins) && market.plugins.length === 1,
      "Expected one plugin in .claude-plugin/marketplace.json",
    );
    const listing = object(market.plugins[0], ".claude-plugin/marketplace.json plugins[0]");
    assert(
      listing.name === name && listing.source === "./",
      `Expected ${name} at ./ in .claude-plugin/marketplace.json`,
    );
    if (claude === "versioned") {
      targets.set(".claude-plugin/plugin.json", manifest);
      targets.set(".claude-plugin/marketplace.json plugins[0]", listing);
    } else {
      assert(
        !("version" in manifest) && !("version" in listing),
        "Claude plugin and marketplace must be versionless",
      );
    }
  }

  if (config.lockfile) {
    const lock = loadVersioned("package-lock.json");
    const packages = object(lock.packages, "package-lock.json packages");
    const root = object(packages[""], 'package-lock.json packages[""]');
    assert(lock.name === name && root.name === name, "package-lock.json names must match package.json");
    targets.set("package-lock.json", lock);
    targets.set('package-lock.json packages[""]', root);
  } else {
    assert(
      !existsSync("package-lock.json"),
      "Unexpected package-lock.json with harnessTooling.lockfile disabled",
    );
  }

  for (const [location, target] of targets) {
    assert(
      target.version === version,
      `${location} version must match package.json (${version}), got ${target.version}`,
    );
  }
  if (!next || next === version) {
    console.log(`Checked ${name} ${version} (${checked.size} manifests)`);
    return;
  }

  for (const target of targets.values()) target.version = next;
  for (const [file, doc] of documents) {
    writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
    console.log(`Updated ${file} to ${next}`);
  }
}
