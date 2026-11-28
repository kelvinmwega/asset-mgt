# Plan: next16-dependency-refresh

> **What this is:** The plan-mode output for a T2 (or T3, after DESIGN.md) delivery, committed so an interrupted run can resume. Produced by `/ship` step 3 after the operator's approval.
>
> **Where it lives:** `docs/features/<slug>/PLAN.md` on the feature branch.
>
> **How long it is:** One page. If the task list will not fit on a page, the work is T3 or should be split.
>
> **Resume protocol:** there is no state file. Resuming = checkout the branch, read this plan, read the diff, continue from the first unchecked task.

---

**Slug:** `next16-dependency-refresh`
**Branch:** `feat/next16-dependency-refresh`
**Tier:** T3 — moves the deny-by-default auth gate and its secret path from edge `middleware.ts` to Node `proxy.ts`, and retires a CLAUDE.md env carve-out (ADR-003)
**Brief / story:** `docs/features/next16-dependency-refresh/TECH-SPEC.md` + US-001 (backlog issue #47)
**Design (T3 only):** `docs/features/next16-dependency-refresh/TECH-SPEC.md` — stands in for `DESIGN.md`: its advisor ruling of 2026-11-28 (GO-WITH-CONDITIONS, C1–C10, C10 as overruled) names this story's whole security surface in § 5
**Refuters:** 3
**Date:** `2026-11-28T19:48:02Z`

## Goal

`main` runs Next 16.4.6 on a bounded Node 26 with every direct dependency current inside the stated pins, and has zero open Dependabot alerts. The auth gate is `src/proxy.ts` on the Node runtime, reads its secret through `env()`, and CI boots it and exercises it end to end on every run. Gate behaviour, the matcher literal and existing sessions are unchanged.

**Pre-launch (main thread, not a row):** install Node 26.13.1 side by side with `nvm install 26.13.1`, leaving the nvm default alias on 24 — measured: the local default is v24.14.0 and no v26 is installed · `ls ~/.nvm/versions/node` · 2026-11-28T19:43Z; v26.13.1 is the newest 26.x and is LTS · nodejs.org `dist/index.json` · same time.

**Post-wave (main thread, not a row):** the full local suite on Node 26; push and open the PR; C8 and C9 evidence read from Vercel; the one-line `docs/DPA-TRANSFER-NOTE.md` commit that C8's `fra1` reading licenses; C1–C10 answered one by one in the PR body; after merge, the Dependabot count, PR #43, the `backup.yml` state and the post-promote checks.

**Deviations from TECH-SPEC § 3's commit grouping, for the operator to approve with this plan:**

- The matcher probe is re-pointed in task 2, with the gate, where § 3 puts it in commit 6. Left there, `pnpm matcher:probe` is red on every commit from 2 to 5.
- `test/repo-config.test.ts` is built guard by guard beside the line each guard defends — I5 in task 3, I3 in task 5, I4 in task 6 — where § 3 writes all three in commit 6. Each guard is then red-proved in the task that lands its production line.
- § 3's sixth commit is two rows here: CI and guards (task 6), then docs (task 7).

## Acceptance criteria

Invariants I1 to I5 are copied from TECH-SPEC section 6; conditions C1, C2, C5, C8 and C10 and criteria AC1 to AC15 from the US-001 block in section 7. Conditions C3, C4, C6, C7 and C9 are I1 to I5 in that order. AC16 is this plan's own.

### Invariants (TECH-SPEC § 6)

- [ ] **I1** — Exactly one auth gate, proved against the compiled build (C3). After every CI build, `pnpm matcher:probe` asserts all of the following, and a missing manifest fails it:
  - `middleware-manifest.json`'s `middleware` is empty;
  - `functions-config-manifest.json` has exactly one `functions['/_middleware']` entry with `runtime === 'nodejs'` and exactly one matcher;
  - under that matcher, `/` is the only public path in the brute-forced short-path space;
  - every `EXPECTED_PUBLIC` route stays public, and every `MUST_STAY_GATED` route stays gated.
  - Fails when someone deletes or edits `config.matcher`, reintroduces a `middleware.ts`, sets a `basePath`, or Next changes how it compiles matchers.
- [ ] **I2** — The gate's code path is proved end to end on every CI run (C4). A post-build step runs `next start` on the env-free build. Its env is set at step level only: the four app vars with throwaway per-run values, `AUTH_TRUST_HOST=true`, and a non-routable `DATABASE_URL`. It asserts:
  - `/` and `/signin` return 200;
  - with no cookie, `/assets`, `/admin/users`, `/me/assignments` and `/health` return 307 with `Location` path `/signin` and `callbackUrl` equal to the requested URL;
  - `/health` with a JWT minted from the run's secret returns 200, and with a different secret returns 307 with `callbackUrl`;
  - a second boot without `AUTH_SECRET` makes `/health` return 5xx, never 200 and never 307.
  - Fails when someone deletes the proxy, gives the factory a constant or fallback secret, lets the gate open a DB connection, drops the `callbackUrl` assertion (the layout's `requireRole` backstop then satisfies a bare 307), or moves the smoke env to job level.
  - Red-proved three ways: `src/proxy.ts` deleted; a constant secret in the factory; a fallback secret in the factory.
- [ ] **I3** — Every dependency override is ceilinged and justified (C6). A test parses `package.json`. Every `pnpm.overrides` value must be a caret range `^x.y.z`, and every override key must appear in `docs/RUNBOOK.md` § "Dependency overrides", with its advisory, floor, ceiling and removal condition. Fails when someone writes an exact pin (`0.35.3`, `8.0.2`), an open floor (`>=8.0.2`), or an override with no runbook line. Red-proved on each of the three.
- [ ] **I4** — Every GitHub Action is SHA-pinned (C7). A test asserts that every `uses:` in every file under `.github/workflows/` is `owner/repo@<40-hex>`, followed by a `# vX.Y.Z` comment, and that `.github/dependabot.yml` covers the `github-actions` ecosystem. Fails when someone adds or reverts any action, in any workflow, to a tag or branch ref. Red-proved with a tag-pinned `uses:`.
- [ ] **I5** — One bounded Node major everywhere (C9). A test asserts that these all agree on one major, today 26:
  - the `.nvmrc` major;
  - `engines.node`, which may only be `26.x`, `^26.…` or `~26.…`;
  - the `@types/node` caret major;
  - `process.versions.node` at test time.
  - No workflow may hard-code `node-version`. Fails when someone widens `engines` to an open range (`>=`, `*`, `||`), pins a different Node in CI, or bumps one of the four alone.
  - Red-proved with `engines.node: ">=26"` and with a hard-coded `node-version` in a workflow.

### Advisor conditions that bind this story alone (TECH-SPEC § 5)

- [ ] **C1** — The secret comes through the real `env()`. `src/proxy.test.ts` calls `proxyAuthConfig()` against the real `env()`.
  - It runs `vi.resetModules()` and a dynamic import before every case, and populates the other three vars.
  - It keeps all four existing assertions: throws naming `AUTH_SECRET`; passes the secret through; never yields a truthy secret when it is absent; does not mutate `authConfig`.
  - Red-proved three ways: `.default("dev-secret")` in `src/lib/env.ts`; `process.env.AUTH_SECRET || "dev-secret"`; `Object.assign(authConfig, …)`.
  - `src/lib/env.ts` is unchanged in the diff: any edit there is a red flag.
- [ ] **C2** — Lazy factory form, and no Prisma anywhere in the gate's imports.
  - The source-shape test, retargeted at `src/proxy.ts`, asserts `NextAuth(proxyAuthConfig)` is present, and that `NextAuth(proxyAuthConfig())` and `NextAuth(authConfig)` are absent.
  - A new test imports `src/auth.proxy.ts` with `@prisma/client`, `@/lib/db` and `@/auth` mocked to throw on load.
  - Red-proved two ways: `NextAuth(proxyAuthConfig())`; `import "@/lib/db"` added to `src/auth.config.ts`.
- [ ] **C5** — No secret baked into the build. `AUTH_SECRET=<random sentinel> pnpm build`, then a grep of all of `.next/` (including `static/`), finds zero hits, recorded for the PR body. Red-proved via a temporary `env: { AUTH_SECRET: … }` in `next.config.ts`, which must produce a hit and is not committed.
- [ ] **C8** — Where the gate runs is settled before merge.
  - Read the proxy's execution region from the preview deployment's platform listing (dashboard or `vercel inspect`), or from a runtime-log region, with today's production edge middleware as the control.
  - If it is `fra1`: `docs/DPA-TRANSFER-NOTE.md` gains a line saying the gate decrypts the JWT in `fra1`.
  - Otherwise: no merge until the region is pinned, or the note is reviewed under its "region move" clause.
  - After promote, confirm it from the runtime-log region. Read the function segment of `x-vercel-id`, not its ingress PoP.
- [ ] **C10** — `backup.yml` stays disabled and gets SHA pins only (operator overrule, 2026-11-28, of "backup hotfix first").
  - This PR's only change to `.github/workflows/backup.yml` is SHA-pinning its `uses:` lines (`actions/upload-artifact` → v7.0.2). The file's diff touches no other line.
  - After merge, the workflow's state is still disabled.
  - The PR body records the overrule against the advisor's original wording.

### Story criteria (TECH-SPEC § 7, US-001)

- [ ] **AC1** — The following resolve in the lockfile:
  - `next` and `eslint-config-next` 16.4.6; `react` and `react-dom` 19.3.1;
  - `typescript` 6.0.x; `eslint` 10.x; `vitest` 5.1.x; `jsdom` 31.x; `@testing-library/jest-dom` 8.x; `zod` ≥ 4.6.6;
  - every other direct dependency at its latest.
- [ ] **AC2** — `pnpm outdated` lists only the stated pins, each with its reason recorded for the PR body: Prisma 6.19.3; TypeScript 6; `@types/node` `^26`; pnpm 10.x via `packageManager`.
- [ ] **AC3** — After merge, `main` has zero open Dependabot alerts on both manifests.
  - Alerts close because the vulnerable version is gone, verified by `pnpm audit` against the post-upgrade lockfile.
  - Any dismissal carries lockfile evidence (lesson `tooling/audit-from-the-lockfile`).
  - PR #43 is closed as superseded.
- [ ] **AC4** — Overrides are re-derived from the post-upgrade lockfile:
  - `sharp`, `postcss` and `qs` are deleted unless a requester still resolves below the floor;
  - `effect@<3.22.1 → ^3.22.5` and `deepmerge-ts@<8.0.0 → ^8.0.2` are added;
  - `prisma generate` (postinstall) and `prisma migrate deploy` (real-DB suite) run green on them in CI;
  - each override has its `docs/RUNBOOK.md` line (I3).
- [ ] **AC5** — `.nvmrc` is `26`, `engines.node` is `"26.x"` and `@types/node` is `^26` (I5).
- [ ] **AC6** — `src/app/health/route.ts` returns `runtime: process.version`.
- [ ] **AC7** — Before merge, the PR body records production's current Node major, read from the last production build log.
- [ ] **AC8** — `src/proxy.ts` exports `proxy`, and its imports are exactly `next-auth` and `@/auth.proxy`.
  - Its matcher literal is byte-identical to the one in `src/middleware.ts` at `a10d88a`, and both "cannot see" notes move with it.
  - `src/auth.proxy.ts` exports `proxyAuthConfig()` returning `{ ...authConfig, secret: env().AUTH_SECRET }`, and stays a separate, Prisma-free module.
  - `src/middleware.ts`, `src/auth.edge.ts` and `src/middleware.test.ts` no longer exist, and every assertion `src/middleware.test.ts` held is carried into `src/proxy.test.ts` or its retirement is named in the task report (lesson `process/replacement-drops-test-acs`).
  - The build prints no `middleware` deprecation warning.
- [ ] **AC9** — Lint.
  - ESLint 10 runs on `eslint-config-next`'s native flat config, and `@eslint/eslintrc` and FlatCompat are removed.
  - The no-native-`<select>` rule and every ignore carry over verbatim: `test/no-native-select.test.ts` stays green.
  - Any `react-hooks` 7 disable is per-line, with a reason.
  - The `.npmrc` eslint hoist is removed only if lint passes without it.
- [ ] **AC10** — `ci.yml`.
  - Actions are at checkout v7.0.1, setup-node v7.1.0 and pnpm/action-setup v6.1.1, each pinned to its commit SHA with a `# vX.Y.Z` comment (I4).
  - `.github/dependabot.yml` covers `github-actions` (weekly, grouped).
  - The matcher probe step follows the build (I1), and the gate smoke step is added after it (I2).
  - The job's id and display name stay `ci`, Node comes from `.nvmrc`, pnpm from `packageManager`, and the `postgres:17` service is unchanged.
- [ ] **AC11** — CI is fully green: lint, typecheck, unit plus real-DB tests on Node 26, the env-free build, the probe and the smoke. The time-zone suites pass, and are not skipped.
- [ ] **AC12** — Docs are updated:
  - CLAUDE.md: the second env carve-out is retired, "middleware" becomes "proxy", Next 16, and Node 26 with bounded `engines`;
  - `docs/DESIGN.md`: the stack row and security constraint 1;
  - `README.md` line 42, `PRODUCT.md` line 114, and the source comments that name "middleware";
  - retros and other dated history are left as written.
- [ ] **AC13** — ADR-003 is committed with the change, and its status reads accepted, naming US-001, once this PR merges.
- [ ] **AC14** — Every condition C1–C10 is answered one by one in the PR body. Every guard a condition names is red-proved by deleting the production line it defends (CLAUDE.md §Process), with `red-prove.sh`, and its table is in the task report.
- [ ] **AC15** — The post-promote checks run in the TECH-SPEC § 3 rollout order, and are recorded on the PR.
- [ ] **AC16** — Every stage of every task works inside these local rules, which no stage may relax:
  - Node 26: the shell default is v24.14.0, so each shell command begins `export PATH="$HOME/.nvm/versions/node/v26.13.1/bin:$PATH"`, and `node -v` prints `v26.13.1` before any `pnpm` command runs.
  - Sandbox: `git`, `gh`, `docker` and any command that listens on a port (`next start`, `next dev`) run with the sandbox off; every other command stays sandboxed.
  - Lockfile: `pnpm-lock.yaml` is this story's deliverable. A task whose Files list it may run `pnpm add`, `pnpm update` and `pnpm install` so that they rewrite it, in its implement and its fix stages alike. Every other install is `pnpm install --frozen-lockfile`, and each stage runs one before its first check, because the branch's lockfile moves between tasks.
  - `.env`: the repository's `.env` holds production values and Next loads it whenever the sandbox is off. No command may depend on it or print it: every `next start` and `next build` run outside the sandbox sets all four app variables explicitly, the gate smoke's no-secret boot must stay secretless when a `.env` is present, and no bare `prisma` command is run.
  - A verification command is never piped; its exit status is read bare.
  - Each commit of this story leaves `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm matcher:probe` green, or the task report names the one that is red and the task that restores it.
  - The auth gate, its secret path and the supply chain are the surface the advisor ruling of 2026-11-28 covers, so working on them is not a tier raise. A surface TECH-SPEC § 5 does not name is. Falling back from S1 to S2 (a literal `process.env.AUTH_SECRET` read) is the operator's call: return `blocked`, never make it.

## Tasks

Each task is one conventional commit with a targeted `git add`. Every row is serial: all seven share `package.json` or `pnpm-lock.yaml`, or build on the row before. Row text is never edited during the story; only the Done cell is ticked.

| #   | Task                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Files                                                                                                                                                                                                          | Domain         | Parallel?    | ACs                          | Done |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------ | ---------------------------- | ---- |
| 1   | Framework: `next` and `eslint-config-next` 16.4.6, `react` and `react-dom` 19.3.1 with `@types/react` and `@types/react-dom` at latest; `dev` drops `--turbopack`; commit the `tsconfig.json` and `next-env.d.ts` edits Next writes on first build as generated; where `eslint-config-next` 16 cannot load through FlatCompat on ESLint 9, move to its native flat config here and leave task 3 the ESLint 10 bump. Local rules: PLAN.md AC16                                  | `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `next-env.d.ts`, `eslint.config.mjs`                                                                                                                        | nextjs         | no           | AC1, AC16                    | [ ]  |
| 2   | Gate: `src/middleware.ts` becomes `src/proxy.ts` exporting `proxy`, `src/auth.edge.ts` becomes `src/auth.proxy.ts` with `proxyAuthConfig()` reading `env().AUTH_SECRET`, `src/middleware.test.ts` becomes `src/proxy.test.ts` against the real `env()` with the lazy-form and Prisma-free guards; `scripts/matcher-probe.mjs` reads both manifests; the `src/auth.config.ts` docblock names the proxy. Local rules: PLAN.md AC16                                               | `src/proxy.ts`, `src/auth.proxy.ts`, `src/proxy.test.ts`, `src/middleware.ts`, `src/auth.edge.ts`, `src/middleware.test.ts`, `src/auth.config.ts`, `scripts/matcher-probe.mjs`                                 | nextjs         | no — after 1 | AC8, C1, C2, I1, AC16        | [ ]  |
| 3   | Toolchain and runtime: `typescript` 6.0.3; `eslint` 10 on `eslint-config-next`'s native flat config with `@eslint/eslintrc` removed; `vitest` 5.1.2, `jsdom` 31, `@testing-library/jest-dom` 8 and every remaining dev dependency at latest; `packageManager` at pnpm 10.34.9; Node 26 in `.nvmrc`, `engines.node` and `@types/node`; `/health` returns `runtime`; the I5 guard opens `test/repo-config.test.ts`; the time-zone suites run and pass. Local rules: PLAN.md AC16 | `package.json`, `pnpm-lock.yaml`, `.nvmrc`, `.npmrc`, `eslint.config.mjs`, `vitest.config.ts`, `vitest.setup.ts`, `src/app/health/route.ts`, `test/repo-config.test.ts`, `src/`, `test/`, `scripts/`           | tooling        | no — after 2 | AC1, AC5, AC6, AC9, I5, AC16 | [ ]  |
| 4   | Runtime dependencies: every remaining direct dependency at latest (`zod` 4.6.7, `lucide-react`, the Radix packages, `tailwind-merge`, `@tailwindcss/postcss`), with Prisma held at 6.19.3, `next-auth` at 5.0.0-beta.32 and `@auth/prisma-adapter` at 2.11.3; `pnpm outdated` then lists only the stated pins. Local rules: PLAN.md AC16                                                                                                                                       | `package.json`, `pnpm-lock.yaml`, `src/`                                                                                                                                                                       | frontend-react | no — after 3 | AC1, AC2, AC16               | [ ]  |
| 5   | Overrides re-derived from the post-upgrade lockfile: `sharp`, `postcss` and `qs` deleted unless a requester still resolves below the floor; `effect` and `deepmerge-ts` added caret-ceilinged; a `docs/RUNBOOK.md` § "Dependency overrides" line per override; the I3 guard joins `test/repo-config.test.ts`; `pnpm audit` on the resulting lockfile is clean, or each remaining finding is listed with its lockfile evidence. Local rules: PLAN.md AC16                       | `package.json`, `pnpm-lock.yaml`, `docs/RUNBOOK.md`, `test/repo-config.test.ts`                                                                                                                                | tooling        | no — after 4 | AC4, I3, AC3, AC16           | [ ]  |
| 6   | CI and guards: `ci.yml` actions SHA-pinned at the AC10 versions; `backup.yml` gets its `uses:` SHA pin and no other change; `.github/dependabot.yml` for `github-actions`; `scripts/gate-smoke.mjs` with a `gate:smoke` script and its step-scoped CI step after the probe; the I4 guard joins `test/repo-config.test.ts`; the C5 sentinel build and its control are run and recorded. Local rules: PLAN.md AC16                                                               | `.github/workflows/ci.yml`, `.github/workflows/backup.yml`, `.github/dependabot.yml`, `scripts/gate-smoke.mjs`, `test/repo-config.test.ts`, `package.json`                                                     | tooling        | no — after 5 | I2, I4, AC10, C5, C10, AC16  | [ ]  |
| 7   | Docs: CLAUDE.md retires the second env carve-out and says proxy, Next 16 and Node 26 with bounded `engines`; `docs/DESIGN.md` stack row and security constraint 1; `README.md` line 42; `PRODUCT.md` line 114; ADR-003 status; the source comments and the landing-page line that name "middleware"; `claim-sweep.sh` over the retired claims. Local rules: PLAN.md AC16                                                                                                       | `CLAUDE.md`, `docs/DESIGN.md`, `README.md`, `PRODUCT.md`, `docs/adr/ADR-003-node-proxy-auth-gate.md`, `src/app/page.tsx`, `src/app/signin/`, `src/components/nav-link.tsx`, `src/components/nav-link.test.tsx` | process        | no — after 6 | AC12, AC13, AC16             | [ ]  |

## Test approach

- **New/changed tests:** `src/proxy.test.ts` (C1 secret path through the real `env()`, C2 lazy form and Prisma-free import graph, the carried matcher suite); `test/repo-config.test.ts` (I3 override shape and runbook lines, I4 SHA-pinned actions, I5 one bounded Node major); `scripts/matcher-probe.mjs` across both manifests (I1); `scripts/gate-smoke.mjs` booting `next start` (I2).
- **Falsifiability:** every guard above is red-proved with `red-prove.sh`, one mutation per guard, by the mutations its criterion names; I2's three and C5's control are run by hand against a real build and their output recorded. No guard is accepted on a green run alone.
- **Local scope (T3):** full local suite on Node 26 — `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm matcher:probe`, `pnpm gate:smoke` — run by the main thread on the final head before the push.
- **What local runs cannot prove:** the real-DB suites. Sandboxed runs skip them, and Docker is not running — measured · `docker ps` · 2026-11-28T19:44Z. TECH-SPEC § 8 already rules that only CI's Postgres 17 service container on Node 26 counts, so AC4's Prisma clause and AC11 are proved by the PR's `ci` run. The env-free build is likewise proved only in CI, which has no `.env`.
- **Screenshots:** tasks 1, 2 and 4 take the baseline pass at 390 and 1280 with the comparand "no spec — baseline". Without Docker only `/` and `/signin` render; signed-in pages are named as not shot.
- **Goal gate:** not set; the operator can ask for one at approval.

## LEARNINGS consulted

- `nextjs/anchor-matcher-exclusions` — the matcher literal moves byte for byte (AC8), and the probe still brute-forces the compiled pattern (I1).
- `nextjs/nextauth-lazy-config` — `NextAuth(proxyAuthConfig)`, never its result, guarded by C2's source-shape test.
- `nextjs/edge-env-literal-access` — stops binding once the gate is on Node; the literal-read guard is retired with its reason, and `/retro` updates the card.
- `nextjs/async-params-next-16` — every `params` is already a `Promise` (TECH-SPEC § 2); task 1's build is the check.
- `nextjs/next-dev-origin-403` — browser passes open `http://localhost:<port>`, never `127.0.0.1`.
- `tooling/overrides-need-a-ceiling` — I3 makes it a test; the `sharp` override that pinned the flagged version is the worked example.
- `tooling/audit-from-the-lockfile` and `tooling/lockfile-scans-parse` — task 5 audits the resolved lockfile and parses it, and a dismissal carries its evidence.
- `tooling/hook-globs-vs-ci-steps` — the hooks cover lint and typecheck; the main thread runs test, build, probe and smoke before the push.
- `tooling/eslint-flat-config-globs` — the no-native-`<select>` rule's fixture suite must stay green across the flat-config move (AC9).
- `tooling/in-repo-artifacts-break-tree-walkers` — the launch copy goes to the session directory, and `.claude/**` and `.pnpm-store/**` stay excluded in the new ESLint config.
- `tooling/turbopack-refuses-symlinked-node-modules` — a stage that builds one commit in isolation uses a detached worktree and an offline frozen install.
- `prisma-postgres/prisma-cli-autoloads-env` — no bare `prisma` command (AC16).
- `process/verify-plan-facts-against-repo` — versions, engines, peer ranges, action tags, alert counts and local tool versions below were read today, each with its command.
- `process/replacement-drops-test-acs` — `src/middleware.test.ts`'s assertions are a carry-over checklist (AC8).
- `process/known-red-baseline` — a commit that is red names its restorer (AC16); no red baseline is carried to the push.
- `testing/source-grep-guard-closes-a-spelling` — C1 asserts behaviour through the factory; only the lazy-form check reads source, comments stripped.
- `testing/restore-env-by-delete` — `src/proxy.test.ts` restores absent variables by deleting them.
- `testing/pin-timezones-both-signs` — the time-zone suites are run deliberately on Node 26 (AC11).

**Facts read off the repo and the registries, 2026-11-28T19:43Z–19:48Z:**

- measured: `next` 16.4.6, `react` 19.3.1, `eslint` 10.16.0, `vitest` 5.1.2, `jsdom` 31.0.1, `@testing-library/jest-dom` 8.0.0, `zod` 4.6.7, `typescript` 6.0.3 (newest 6.x), `pnpm` 10.34.9 (newest 10.x), `effect` 3.22.5, `deepmerge-ts` 8.0.2 · `pnpm outdated --format json` and registry.npmjs.org packuments.
- measured: `typescript-eslint` 8.74.0 peers on `typescript >=4.8.4 <6.1.0` and `eslint ^8.57.0 || ^9.0.0 || ^10.0.0`; `@prisma/config` 6.19.3 pins `effect` 3.21.0 and `deepmerge-ts` 7.1.5 · same packuments.
- measured: `jsdom` 31.0.1 engines are `^22.22.2 || ^24.15.0 || >=26.0.0`, so the local v24.14.0 fails them by one minor; `vitest` 5.1.2 engines are `^22.12.0 || ^24.0.0 || >=26.0.0` · same packuments.
- measured: action commits — `actions/checkout` v7.0.1 `3d3c42e5aac5ba805825da76410c181273ba90b1`; `actions/setup-node` v7.1.0 `949feb2413d6458794dcd2491c4babbbce0c15c1`; `actions/upload-artifact` v7.0.2 `cf430e030ddbb5b0abf93d22962f4752f3646cd9`; `pnpm/action-setup` v6.1.1 is an annotated tag whose object `9bbca1e9dc2902adb87e8780fe5c98796985a62d` dereferences to commit `73e46992e05b19abd31f2f3c20e0e7370d762115`, and the commit is what is pinned · `gh api repos/<owner>/<repo>/git/ref/tags/<tag>`.
- measured: 47 open Dependabot alerts, PR #43 open, `backup.yml` in state `disabled_inactivity`, story issue #47 open · `gh api` and `gh pr list`.
- measured: every commit on `main` carries a PR number, so `main` receives this story as one squash commit · `git log --oneline -8`.
- assumed: Turbopack resolves `server-only` to the empty module for the proxy layer (TECH-SPEC § 4 S1); task 2's build and task 6's smoke are the proof.
- assumed: `eslint-config-next` 16.4.6 ships a native flat config that loads on ESLint 10; task 3 is the proof.

## Risks & escalation triggers

- A fix stage reads the workflow's frozen-lockfile sentence over AC16 and declines to re-resolve the lockfile → its finding stays open and is answered by one post-wave `engineer` round, disclosed in the PR.
- S1 fails on the Turbopack build (`server-only` reaches the proxy bundle) → the task returns `blocked`; S2 reinstates the carve-out ADR-003 retires, so it is the operator's call with the advisor, never a stage's.
- `next build` 16 cannot keep the edge `middleware.ts` probe green at task 1's commit → task 1 names it and task 2 restores it; `main` never sees the gap, since the PR lands as one squash commit.
- `eslint-config-next` 16 will not load through FlatCompat on ESLint 9 → the flat-config move comes forward into task 1, as its row allows.
- The Radix, `lucide-react` and React minors move markup or icons → the component suites are the guard; a signed-in screenshot pass needs Docker, which is down, so it is offered at the PR gate, not claimed.
- C8 reads a region other than `fra1` → no merge until the region is pinned or the DPA note is reviewed; this plan does not pre-empt that decision.
- Node 26 changes `Intl` output → the time-zone suites fail loudly in task 3 and the fix is in the code under test, never a skipped suite.
- **Raise the tier if:** nothing sits above T3; a surface TECH-SPEC § 5 does not name — a new public path, a change to `requireRole`, a session or cookie format change, a schema change — stops the task as `tierRaise` for a fresh advisor consult.
- **Escalate to the strategy owner if:** the strategic premise looks wrong. Do not improvise strategy.

## Out of scope

Prisma 7 and its driver-adapter migration; pnpm 11 and 12; any Postgres major change; any change to `backup.yml` beyond its SHA pin (issue #48); React Compiler and Cache Components; `next/image` configuration; making `/health` public or a liveness probe; the AM-06 PWA; Dependabot npm version-update PRs; the operator's uncommitted `.env.example` edit, `ROADMAP.md` and `docs/superpowers/`, which stay untouched in the working tree; the studio lesson card `nextjs/edge-env-literal-access`, which `/retro` updates.

## Delivery record

Written by `/ship` at the end of each launch, every line below by the record generator and never by hand.
