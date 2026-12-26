import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";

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

/** @param {Record<string, unknown>} pkg */
function checkEntries(pkg) {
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
  entry(object(pkg.exports, "package.json exports")["./server"]);
  const omp = object(pkg.omp, "package.json omp");
  if ("extensions" in omp) {
    assert(Array.isArray(omp.extensions) && omp.extensions.length, "Expected omp.extensions to list files");
    omp.extensions.forEach(entry);
  }
}

/**
 * Check every release location before the first write. The package owns the
 * version, while the plugin declares which other manifests should carry it.
 * @param {string | undefined} next
 */
export function release(next) {
  /** @type {Map<string, Record<string, unknown>>} */
  const documents = new Map();
  /** @param {string} file */
  function load(file) {
    const contents = readFileSync(file, "utf8");
    try {
      const doc = object(JSON.parse(contents), file);
      documents.set(file, doc);
      return doc;
    } catch (error) {
      throw new Error(`${file}: ${error}`);
    }
  }

  const pkg = load("package.json");
  const { name, version } = pkg;
  assert(typeof name === "string" && name, "Missing package.json name");
  assert(typeof version === "string" && stable.test(version), "Expected package.json version X.Y.Z");
  const config = object(pkg.harnessTooling, "package.json harnessTooling");
  assert(
    config.claude === "versioned" || config.claude === "versionless",
    "Set harnessTooling.claude to versioned or versionless",
  );
  assert(typeof config.lockfile === "boolean", "Set harnessTooling.lockfile to true or false");
  checkEntries(pkg);

  const plugin = load("plugin.json");
  assert.equal(plugin.name, name, "plugin.json name must match package.json");
  assert.equal(
    plugin.$schema,
    "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
    "Expected Agent Plugins 1.0.0 in plugin.json",
  );
  const claude = load(".claude-plugin/plugin.json");
  assert.equal(claude.name, name, ".claude-plugin/plugin.json name must match package.json");
  const market = load(".claude-plugin/marketplace.json");
  assert(
    Array.isArray(market.plugins) && market.plugins.length === 1,
    "Expected one plugin in .claude-plugin/marketplace.json",
  );
  const listing = object(market.plugins[0], ".claude-plugin/marketplace.json plugins[0]");
  assert(
    listing.name === name && listing.source === "./",
    `Expected ${name} at ./ in .claude-plugin/marketplace.json`,
  );

  const targets = new Map([
    ["package.json", pkg],
    ["plugin.json", plugin],
  ]);
  if (config.claude === "versioned") {
    targets.set(".claude-plugin/plugin.json", claude);
    targets.set(".claude-plugin/marketplace.json plugins[0]", listing);
  } else {
    assert(
      !("version" in claude) && !("version" in listing),
      "Claude plugin and marketplace must be versionless",
    );
  }
  if (config.lockfile) {
    const lock = load("package-lock.json");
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
    console.log(`Checked ${name} ${version} (${documents.size} manifests)`);
    return;
  }

  for (const target of targets.values()) target.version = next;
  for (const [file, doc] of documents) {
    if (config.claude === "versionless" && file.startsWith(".claude-plugin/")) continue;
    writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
    console.log(`Updated ${file} to ${next}`);
  }
}
