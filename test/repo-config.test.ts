// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const WORKFLOWS = ".github/workflows";

function read(relative: string): string {
  return readFileSync(path.join(ROOT, relative), "utf8");
}

const pkg = JSON.parse(read("package.json")) as {
  engines?: { node?: string };
  devDependencies?: Record<string, string>;
};

/**
 * Every workflow file, so a guard over workflows cannot pass by reading only
 * the one it was written against.
 */
function workflowFiles(): string[] {
  return readdirSync(path.join(ROOT, WORKFLOWS))
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => path.posix.join(WORKFLOWS, name));
}

/**
 * `.nvmrc`'s major. Only a version is accepted: an alias such as `lts/*` or
 * `node` is a major chosen by whoever runs it, so it reads as no major.
 */
function nvmrcMajor(text: string): number | undefined {
  const match = /^v?(\d+)(?:\.\d+){0,2}$/.exec(text.trim());
  return match ? Number(match[1]) : undefined;
}

/**
 * `engines.node`'s major, from an allow-list of the bounded spellings, because
 * Vercel resolves an open range (`>=`, `*`, `||`) to its newest major
 * (TECH-SPEC § 1) and the major then moves with no commit here.
 */
function enginesMajor(range: string | undefined): number | undefined {
  const match = /^(?:(\d+)\.x|[\^~](\d+)(?:\.\d+){0,2})$/.exec(range ?? "");
  return match ? Number(match[1] ?? match[2]) : undefined;
}

/** `@types/node`'s major, read only from a caret range on one major. */
function typesNodeMajor(spec: string | undefined): number | undefined {
  const match = /^\^(\d+)(?:\.\d+){0,2}$/.exec(spec ?? "");
  return match ? Number(match[1]) : undefined;
}

/**
 * Workflow lines that could set CI's Node major, as `<file>:<line>: <text>`.
 *
 * A drift guard over hand-edited YAML, not a YAML reader. Its read scope is
 * every line of every workflow file, comments included: a line holding
 * `node-version` in any letter case, other than as `node-version-file`, is
 * refused, and so is a line holding `node-version-file` that is not exactly
 * `node-version-file: .nvmrc` after its indent. Nothing else in a workflow is
 * read, so a job that gets Node some other way, a container image say, is
 * outside it; the job that runs this suite is held by `process.versions.node`
 * instead.
 */
function nodeVersionOffenders(files: readonly string[]): string[] {
  return files.flatMap((file) =>
    read(file)
      .split("\n")
      .map((line, index) => ({ line, where: `${file}:${index + 1}` }))
      .filter(
        ({ line }) =>
          /node-version(?!-file)/i.test(line) ||
          (/node-version-file/i.test(line) &&
            !/^\s*node-version-file: \.nvmrc\s*$/.test(line)),
      )
      .map(({ line, where }) => `${where}: ${line.trim()}`),
  );
}

const runningMajor = Number(process.versions.node.split(".")[0]);

describe("I5 — the Node major CI tests is the one Vercel runs (C9)", () => {
  it(".nvmrc names a Node version, not an alias", () => {
    expect(
      nvmrcMajor(read(".nvmrc")),
      `.nvmrc must hold a version such as 26, read ${JSON.stringify(read(".nvmrc"))}`,
    ).toBeDefined();
  });

  it("engines.node is bounded to one major", () => {
    expect(
      enginesMajor(pkg.engines?.node),
      `engines.node must be <major>.x, ^<major>… or ~<major>…, read ${JSON.stringify(pkg.engines?.node)}`,
    ).toBeDefined();
  });

  it("@types/node is a caret range on one major", () => {
    const spec = pkg.devDependencies?.["@types/node"];
    expect(
      typesNodeMajor(spec),
      `@types/node must be ^<major>…, read ${JSON.stringify(spec)}`,
    ).toBeDefined();
  });

  it(".nvmrc, engines.node, @types/node and the running Node agree on one major", () => {
    const majors = {
      nvmrc: nvmrcMajor(read(".nvmrc")),
      engines: enginesMajor(pkg.engines?.node),
      typesNode: typesNodeMajor(pkg.devDependencies?.["@types/node"]),
      running: runningMajor,
    };
    expect(majors, `read ${JSON.stringify(majors)}`).toEqual({
      nvmrc: runningMajor,
      engines: runningMajor,
      typesNode: runningMajor,
      running: runningMajor,
    });
  });

  it("no workflow hard-codes a Node version", () => {
    const files = workflowFiles();
    expect(files).toContain(`${WORKFLOWS}/ci.yml`);
    const offenders = nodeVersionOffenders(files);
    expect(
      offenders,
      `Node comes from .nvmrc through node-version-file; refused:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
