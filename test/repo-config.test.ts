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
  resolutions?: Record<string, string>;
  pnpm?: { overrides?: Record<string, string> };
};

const RUNBOOK = "docs/RUNBOOK.md";
const OVERRIDES_HEADING = "## Dependency overrides";
const OVERRIDES_HEADER = [
  "Override",
  "Advisory",
  "Floor",
  "Ceiling",
  "Remove when",
];

type OverrideRow = {
  key: string;
  advisory: string;
  floor: string;
  ceiling: string;
  removeWhen: string;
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

/**
 * Every override pnpm takes from package.json: `resolutions` merged under
 * `pnpm.overrides`, the merge pnpm 10's `getOptionsFromRootManifest` makes, so
 * an override moved to the Yarn field is still read. An override set in
 * `pnpm-workspace.yaml` is outside this read scope.
 */
function overrides(): Record<string, string> {
  return { ...pkg.resolutions, ...pkg.pnpm?.overrides };
}

/**
 * The floor and ceiling of a `^x.y.z` range, and undefined for any other
 * spelling. An exact pin freezes whatever version the next advisory flags, as
 * `sharp@<0.35.0 → 0.35.3` did (TECH-SPEC § 1), and an open floor adopts an
 * unreviewed major at the next install (lesson tooling/overrides-need-a-ceiling).
 */
function caretBounds(
  value: string,
): { floor: string; ceiling: string } | undefined {
  const match = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (!match) return undefined;
  const [major, minor, patch] = match.slice(1).map(Number);
  const ceiling =
    major > 0
      ? `${major + 1}.0.0`
      : minor > 0
        ? `0.${minor + 1}.0`
        : `0.0.${patch + 1}`;
  return { floor: match.slice(1).join("."), ceiling: `<${ceiling}` };
}

/**
 * The rows of the table under `## Dependency overrides` in docs/RUNBOOK.md.
 *
 * A drift guard over hand-edited markdown, not a markdown reader. Its read
 * scope is the lines after that heading, which must occur exactly once as a
 * whole line, up to the next line opening `#`; of those, only a line beginning
 * `|` is read. The first such line must be `OVERRIDES_HEADER` and the second a
 * delimiter row; every later one is a row that must end `|`, split on `|` into
 * one cell per header column, and hold its key in backticks. Any other shape
 * throws with the line named, so a row this cannot read fails the guard instead
 * of passing unread, and a cell holding `|` is one such shape.
 */
function overrideRows(): OverrideRow[] {
  const lines = read(RUNBOOK).split("\n");
  const headings = lines.flatMap((line, index) =>
    line === OVERRIDES_HEADING ? [index] : [],
  );
  if (headings.length !== 1) {
    throw new Error(
      `${RUNBOOK} must hold the line "${OVERRIDES_HEADING}" exactly once, found ${headings.length}`,
    );
  }
  const start = headings[0] + 1;
  const end = lines.findIndex(
    (line, index) => index >= start && line.startsWith("#"),
  );
  const table = lines
    .slice(start, end === -1 ? lines.length : end)
    .map((line, offset) => ({
      line,
      where: `${RUNBOOK}:${start + offset + 1}`,
    }))
    .filter(({ line }) => line.startsWith("|"));
  const cellsOf = ({ line, where }: { line: string; where: string }) => {
    const cells = line.endsWith("|")
      ? line
          .slice(1, -1)
          .split("|")
          .map((cell) => cell.trim())
      : [];
    if (cells.length !== OVERRIDES_HEADER.length) {
      throw new Error(
        `${where}: a table line must be ${OVERRIDES_HEADER.length} cells between pipes, read ${line}`,
      );
    }
    return cells;
  };
  const [header, delimiter, ...rows] = table;
  if (
    !header ||
    JSON.stringify(cellsOf(header)) !== JSON.stringify(OVERRIDES_HEADER)
  ) {
    throw new Error(
      `${header?.where ?? RUNBOOK}: the table's header must be | ${OVERRIDES_HEADER.join(" | ")} |`,
    );
  }
  if (
    !delimiter ||
    !cellsOf(delimiter).every((cell) => /^:?-+:?$/.test(cell))
  ) {
    throw new Error(
      `${delimiter?.where ?? RUNBOOK}: the table's second line must be its delimiter row`,
    );
  }
  return rows.map((row) => {
    const [key, advisory, floor, ceiling, removeWhen] = cellsOf(row);
    const unquoted = /^`([^`]+)`$/.exec(key);
    if (!unquoted) {
      throw new Error(
        `${row.where}: the Override cell must be the key in backticks, read ${key}`,
      );
    }
    return { key: unquoted[1], advisory, floor, ceiling, removeWhen };
  });
}

describe("I3 — every dependency override is ceilinged and justified (C6)", () => {
  it.each([
    ["^3.22.5", { floor: "3.22.5", ceiling: "<4.0.0" }],
    ["^0.35.3", { floor: "0.35.3", ceiling: "<0.36.0" }],
    ["^0.0.3", { floor: "0.0.3", ceiling: "<0.0.4" }],
    ["8.0.2", undefined],
    [">=8.0.2", undefined],
    ["^8", undefined],
  ])("reads %s as caret semver does", (value, bounds) => {
    expect(caretBounds(value)).toEqual(bounds);
  });

  it("every override is a caret range ^x.y.z", () => {
    const offenders = Object.entries(overrides())
      .filter(([, value]) => !caretBounds(value))
      .map(([key, value]) => `${key}: ${value}`);
    expect(
      offenders,
      `an override must be ^x.y.z, never an exact pin or an open floor; refused:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });

  it("every override has exactly one runbook row, and every row an override", () => {
    expect(
      overrideRows()
        .map((row) => row.key)
        .sort(),
      `${RUNBOOK} § Dependency overrides must hold one row per override`,
    ).toEqual(Object.keys(overrides()).sort());
  });

  it("each row's floor and ceiling are its override's", () => {
    const rows = new Map(overrideRows().map((row) => [row.key, row]));
    const compared = Object.entries(overrides()).flatMap(([key, value]) => {
      const bounds = caretBounds(value);
      const row = rows.get(key);
      return bounds && row ? [{ key, bounds, row }] : [];
    });
    expect(
      compared.map(({ key, row }) => ({
        key,
        floor: row.floor,
        ceiling: row.ceiling,
      })),
    ).toEqual(
      compared.map(({ key, bounds }) => ({
        key,
        floor: `\`${bounds.floor}\``,
        ceiling: `\`${bounds.ceiling}\``,
      })),
    );
  });

  it("each row names its advisory and when the override goes", () => {
    const unjustified = overrideRows()
      .filter(
        (row) =>
          !/\bGHSA(?:-[a-z0-9]{4}){3}\b/.test(row.advisory) ||
          row.removeWhen === "",
      )
      .map((row) => row.key);
    expect(
      unjustified,
      "each row's Advisory cell names a GHSA id and its Remove when cell is filled",
    ).toEqual([]);
  });
});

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
