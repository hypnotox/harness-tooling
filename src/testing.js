import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

/**
 * Pack a trusted local plugin and run the callback against its files alone.
 * probe executes the caller's JS with the default server export bound to
 * plugin, in a fresh Node process. Print one JSON value for the result.
 * @template T
 * @param {string} root
 * @param {(packed: { scratch: string, installed: string, files: string[], probe: (code: string) => Promise<unknown> }) => Promise<T>} use
 * @returns {Promise<T>}
 */
export async function withPackedPlugin(root, use) {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), "harness-pack-")));
  try {
    const { name } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    if (typeof name !== "string" || !/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name)) {
      throw new Error("package.json needs a valid package name");
    }
    // npm's JSON report varies between releases. Inspect the archive itself.
    await exec("npm", ["pack", "--ignore-scripts", "--pack-destination", scratch], { cwd: root });
    const [archive, ...others] = await readdir(scratch);
    if (!archive || others.length) throw new Error("Expected one packed archive");
    // Give the probe its own package scope even when TMPDIR is inside the plugin.
    await writeFile(join(scratch, "package.json"), "{}");
    const installed = join(scratch, "node_modules", name);
    await mkdir(installed, { recursive: true });
    await exec("tar", ["-xzf", join(scratch, archive), "-C", installed, "--strip-components=1"]);
    const files = await readdir(installed, { recursive: true, withFileTypes: true });
    const paths = files
      .filter((entry) => entry.isFile())
      .map((entry) => relative(installed, join(entry.parentPath, entry.name)));
    return await use({
      scratch,
      installed,
      files: paths.sort(),
      async probe(code) {
        const source = `import plugin from ${JSON.stringify(name + "/server")};\n${code}`;
        const { stdout } = await exec(process.execPath, ["--input-type=module", "-e", source], {
          cwd: scratch,
        });
        return JSON.parse(stdout);
      },
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
