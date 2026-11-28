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

const CI_WORKFLOW = `${WORKFLOWS}/ci.yml`;
const DEPENDABOT = ".github/dependabot.yml";

type ActionRef = {
  where: string;
  text: string;
  pin?: { action: string; sha: string; version: string };
};

/** A line that could name an Action: one holding the word `uses`. */
function namesAction(line: string): boolean {
  return /\buses\b/.test(line);
}

/**
 * A workflow line's Action pin, or undefined unless the line is exactly
 * `<indent>[- ]uses: <owner>/<repo>@<40 hex> # v<x>.<y>.<z>`. A tag or a branch
 * can be moved to other code under the same name, so only a commit SHA fixes
 * what runs, and the version comment is the one Dependabot rewrites with it.
 */
function readPin(line: string): ActionRef["pin"] {
  const match =
    /^ *(?:- )?uses: ([\w.-]+\/[\w.-]+)@([0-9a-f]{40}) # (v\d+\.\d+\.\d+)$/.exec(
      line,
    );
  return match
    ? { action: match[1], sha: match[2], version: match[3] }
    : undefined;
}

/**
 * Every line of the given workflow files that could name an Action, each with
 * its pin when it reads as one.
 *
 * A drift guard over hand-edited YAML, not a YAML reader. Its read scope is
 * every line holding the word `uses`, comments included, and a line that does
 * not read as a pin (`readPin`) is refused with the line named: a quoted value,
 * a local or Docker action, a subpath, a key whose value is folded onto the
 * next line. So a ref this cannot read fails the guard instead of passing
 * unread. A key spelled through an escape inside a quoted YAML scalar is
 * outside the read scope.
 */
function actionRefs(files: readonly string[]): ActionRef[] {
  return files.flatMap((file) =>
    read(file)
      .split("\n")
      .flatMap((text, index) =>
        namesAction(text)
          ? [{ where: `${file}:${index + 1}`, text, pin: readPin(text) }]
          : [],
      ),
  );
}

/**
 * The update entries of .github/dependabot.yml, each as its ecosystem and its
 * directory.
 *
 * A drift guard over hand-edited YAML, not a YAML reader. Its read scope is the
 * lines holding `package-ecosystem` or `directory`. The first must be
 * `  - package-ecosystem: "<name>"` and opens an entry; the second must be
 * `    directory: "<path>"` and sets the open entry's directory, once. Any other
 * spelling of either throws with its line named. Nothing else is read, so an
 * entry naming `directories` instead reads as having no directory, and a
 * schedule GitHub would reject passes here.
 */
function dependabotEntries(): { ecosystem: string; directory?: string }[] {
  const entries: { ecosystem: string; directory?: string }[] = [];
  read(DEPENDABOT)
    .split("\n")
    .forEach((line, index) => {
      const where = `${DEPENDABOT}:${index + 1}`;
      if (line.includes("package-ecosystem")) {
        const match = /^ {2}- package-ecosystem: "([^"]+)"$/.exec(line);
        if (!match) {
          throw new Error(
            `${where}: an entry must open as \`  - package-ecosystem: "<name>"\`, read ${line}`,
          );
        }
        entries.push({ ecosystem: match[1] });
      } else if (line.includes("directory")) {
        const match = /^ {4}directory: "([^"]+)"$/.exec(line);
        const entry = entries.at(-1);
        if (!match || !entry || entry.directory !== undefined) {
          throw new Error(
            `${where}: an entry's directory must be one \`    directory: "<path>"\` line, read ${line}`,
          );
        }
        entry.directory = match[1];
      }
    });
  return entries;
}

describe("I4 — every GitHub Action is SHA-pinned (C7)", () => {
  const SHA = "3d3c42e5aac5ba805825da76410c181273ba90b1";
  const PINNED = `      - uses: actions/checkout@${SHA} # v7.0.1`;

  it.each([
    ["a step's first key", "      - uses: actions/checkout@v7"],
    ["a later key", "        uses: actions/checkout@v7"],
    ["a flow mapping", "      - { uses: actions/checkout@v7 }"],
  ])("reads %s as naming an Action", (_label, line) => {
    expect(namesAction(line)).toBe(true);
  });

  it("does not read a word holding `uses` as naming an Action", () => {
    expect(namesAction("        # refuses servers newer than itself")).toBe(
      false,
    );
  });

  it.each([
    ["a step's first key", PINNED],
    ["a later key", `        uses: actions/upload-artifact@${SHA} # v7.0.2`],
    [
      "a SHA holding every hex digit",
      `      - uses: actions/checkout@${"0123456789abcdef".repeat(3).slice(0, 40)} # v7.0.1`,
    ],
  ])("reads %s as a pin", (_label, line) => {
    expect(readPin(line)).toBeDefined();
  });

  it.each([
    ["a tag", "      - uses: actions/checkout@v7.0.1 # v7.0.1"],
    ["a branch", "      - uses: actions/checkout@main # v7.0.1"],
    ["a short SHA", `      - uses: actions/checkout@${SHA.slice(1)} # v7.0.1`],
    [
      "a 40-char non-hex ref",
      `      - uses: actions/checkout@${"g".repeat(40)} # v7.0.1`,
    ],
    ["a 41-char hex ref", `      - uses: actions/checkout@${SHA}0 # v7.0.1`],
    [
      "an uppercase-hex SHA",
      `      - uses: actions/checkout@${SHA.toUpperCase()} # v7.0.1`,
    ],
    ["no version comment", `      - uses: actions/checkout@${SHA}`],
    ["a major-only comment", `      - uses: actions/checkout@${SHA} # v7`],
    ["no owner", `      - uses: checkout@${SHA} # v7.0.1`],
    ["a local action", "      - uses: ./.github/actions/setup"],
    ["a quoted ref", `      - uses: "actions/checkout@${SHA}" # v7.0.1`],
    ["text after the comment", `${PINNED} pinned`],
    ["a commented-out ref", `      # - uses: actions/checkout@${SHA} # v7.0.1`],
  ])("refuses %s as a pin", (_label, line) => {
    expect(readPin(line)).toBeUndefined();
  });

  it("reads at least one pin in ci.yml", () => {
    expect(actionRefs([CI_WORKFLOW]).filter((ref) => ref.pin)).not.toEqual([]);
  });

  it("every Action in every workflow is pinned to a commit SHA and its version", () => {
    const files = workflowFiles();
    expect(files).toContain(CI_WORKFLOW);
    const offenders = actionRefs(files)
      .filter((ref) => !ref.pin)
      .map((ref) => `${ref.where}: ${ref.text.trim()}`);
    expect(
      offenders,
      `an Action is \`uses: <owner>/<repo>@<40-hex SHA> # vX.Y.Z\`, never a tag or branch; refused:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });

  it("Dependabot updates the github-actions ecosystem at the repository root", () => {
    expect(
      dependabotEntries().filter(
        (entry) => entry.ecosystem === "github-actions",
      ),
    ).toEqual([{ ecosystem: "github-actions", directory: "/" }]);
  });
});

/** The variables scripts/gate-smoke.mjs generates for the server it boots. */
const SMOKE_VARIABLES =
  /\b(?:AUTH_SECRET|AUTH_RESEND_KEY|AUTH_EMAIL_FROM|DATABASE_URL|AUTH_TRUST_HOST)\b/;

/**
 * Lines of ci.yml naming a variable the gate smoke sets for its server, as
 * `<file>:<line>: <text>`.
 *
 * scripts/gate-smoke.mjs generates those values per run and passes them to the
 * server alone. Set in this file at any level, one reaches steps the smoke
 * does not run: at job level it reaches the build, whose env-free run is the
 * standing proof of the lazy-env rule, and the job log prints it.
 *
 * A drift guard over hand-edited YAML, not a YAML reader. Its read scope is
 * every line of ci.yml, comments included, and a line holding one of those
 * names as a whole word is refused whatever surrounds it: a mapping key at any
 * level, a flow mapping, a `$GITHUB_ENV` write. A variable set under a computed
 * name, or by an expression under another key, is outside it. So are other
 * workflow files, whose env never reaches this job.
 */
function smokeVariableLines(): string[] {
  return read(CI_WORKFLOW)
    .split("\n")
    .map((line, index) => ({ line, where: `${CI_WORKFLOW}:${index + 1}` }))
    .filter(({ line }) => SMOKE_VARIABLES.test(line))
    .map(({ line, where }) => `${where}: ${line.trim()}`);
}

describe("I2 — the gate smoke's env reaches its server alone (C4)", () => {
  it.each([
    ["AUTH_SECRET", "      AUTH_SECRET: moved"],
    ["AUTH_RESEND_KEY", "      AUTH_RESEND_KEY: moved"],
    ["AUTH_EMAIL_FROM", "      AUTH_EMAIL_FROM: moved"],
    ["DATABASE_URL", "      DATABASE_URL: moved"],
    ["AUTH_TRUST_HOST", "      AUTH_TRUST_HOST: moved"],
    [
      "a GITHUB_ENV write",
      `        run: echo "AUTH_SECRET=x" >> "$GITHUB_ENV"`,
    ],
  ])("refuses %s", (_label, line) => {
    expect(SMOKE_VARIABLES.test(line)).toBe(true);
  });

  it.each([
    ["TEST_DATABASE_URL", "      TEST_DATABASE_URL: postgresql://x"],
    ["DATABASE_URL_UNPOOLED", "      DATABASE_URL_UNPOOLED: x"],
  ])("admits %s, another variable", (_label, line) => {
    expect(SMOKE_VARIABLES.test(line)).toBe(false);
  });

  it("ci.yml names none of the variables the gate smoke sets", () => {
    const offenders = smokeVariableLines();
    expect(
      offenders,
      `scripts/gate-smoke.mjs sets these for its server alone; refused:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
