# Tech Spec: next16-dependency-refresh

> **What this is:** The technical design phase's canonical artefact — produced by `/architect` step 3 after two operator approvals: the design (step 1) before any story is written, and the decomposition (step 2) before this file commits. The invariants in § 6 become `/ship` acceptance criteria by id; the stories in § 7 are in the PRD story shape, so `/backlog` exports them and `/ship … story: <id>` builds them one at a time.
>
> **Where it lives:** `docs/features/<slug>/TECH-SPEC.md`, merged to the default branch before its stories ship — each story branches from there, and the backlog export links the spec at `blob/main`. A single-story spec may ride on that story's branch instead.
>
> **How long it is:** Three pages — two for the design, one for the stories. A spec that needs more is two specs, or a solution sketch that has not been approved yet.
>
> **Gate:** `/ship` reads § 6 and cites every invariant in its plan; an invariant the plan does not cite is a blocking review finding. At T3 the spec stands in for `DESIGN.md` when its advisor ruling covers the story's security surface. `/architect` never edits a PRD: a story this spec supersedes is marked in the PRD by the operator.

---

**Slug:** `next16-dependency-refresh`
**Source:** ad-hoc — upgrade Next.js to the latest 16.x and every other dependency to latest (TypeScript held at 6, Postgres at 17), move the runtime to Node 26, resolve every open Dependabot alert, and include the CI workflow and CI dependency updates; one user story only, US-001 (operator, 2026-11-28)
**Tier:** T3 — moves the deny-by-default auth gate from edge `middleware.ts` to Node `proxy.ts`, retires a CLAUDE.md env carve-out, and replaces the framework and runtime under Auth.js
**Advisor consult:** 2026-11-28 — GO-WITH-CONDITIONS: G1 (Node proxy) and S1 (secret via `env()`), conditions C1–C10, ADR required. Node 26 was chosen by the operator over the advisor's preference for 24 (§ 4 N). C10 was later overruled by the operator, 2026-11-28 (§ 5).
**Solution sketch:** `docs/intake/asset-mgt/SOLUTION.md`
**ADRs:** [ADR-003](../../adr/ADR-003-node-proxy-auth-gate.md) — auth gate on the Node proxy; env carve-out retired; Node major bounded at 26 (proposed; accepted on US-001 merge)
**Supersedes:** —
**Milestone:** —
**Date:** `2026-11-28T18:28:58Z`
**Status:** Committed

## 1. Problem

The repository is public, and 47 Dependabot alerts are open against `main`: 6 critical, 15 high, 22 medium and 4 low, from 37 distinct advisories across 13 packages. 24 are runtime-scope and 23 development-scope. Most advisories are counted twice, once on `package.json` and once on `pnpm-lock.yaml`.

- **`next` 15.5.22 — 18 alerts, 9 advisories, 3 of them critical.** These include unauthenticated RCE in the image optimiser (GHSA-2464, GHSA-2xp9), reachable because `/_next/image` is excluded from the auth matcher by design; Windows-host RCE (GHSA-p293, not our host); a Server Actions DoS (GHSA-p3m5); and an Edge-runtime `HttpOnly` cookie leak (GHSA-f3mh), which is the runtime our gate runs on. **All nine are patched at `next >= 16.4.5`** (read from each advisory's 16.x range). 16.4.6 is latest.
- **Prisma 6's config loader — `effect` 3.21.0 (high, ReDoS) and `deepmerge-ts` 7.1.5 (high, stack exhaustion).** `@prisma/config@6.19.3` pins both exactly, and 6.19.3 is the last 6.x. Prisma 7 does not fix this: `@prisma/config@7.10.1` pins `effect` 3.20.0, still in the vulnerable range.
- **`sharp` 0.35.3 — 2 high.** This is self-inflicted. PR #41's override `sharp@<0.35.0 → 0.35.3` pins exactly the version both alerts flag (lesson `tooling/overrides-need-a-ceiling`).
- **`zod` 4.4.3 — direct, high**, fixed at 4.6.6. **`source-map-js` 1.2.1 — runtime, high**, via postcss, fixed at 1.2.2.
- **Dev toolchain — 23 alerts.** `undici` ×11 via jsdom 30; `vite` ×5 and `@vitest/mocker` ×2 via vitest 4.1.10; `minimatch`, `brace-expansion` ×2 and `js-yaml` via ESLint 9 and FlatCompat. These are real despite being dev-only, because developer machines hold production credentials.
- **Dependabot PR #43** bumps `@vitest/mocker` without its parent and is superseded by this work.
- **The production Node runtime is untested (pre-existing drift).** `engines.node` is `">=22"`. Vercel resolves `engines` by major, and its docs map `>=22.0.0` to the **latest 26.x**. So production very likely runs Node 26 while CI tests 22 and CLAUDE.md says 22. Not yet confirmed: C9 records the actual value before merge.

**Forcing function:** critical unauthenticated advisories against a deployed, public app. Next 16 also deprecates both the `middleware` file convention and the Edge runtime itself: the 16.4.6 docs mark `runtime: 'edge'` "deprecated", and proxy's runtime "cannot be configured". So the gate has to move eventually, and doing it inside this T3 review pays for that review once.

## 2. Constraints

- **Inherited from the solution sketch and ADR-001:** a single Next.js App Router app, dynamic SSR (`force-dynamic`, never `output: 'export'`), Vercel functions in `fra1`, Neon `eu-central-1` (pooled), Prisma, Auth.js v5 magic-link, JWT sessions. The sketch's "Next.js 15" named the then-current version; 16 is the same stack. ADR-003 amends ADR-001's "split edge/Node config".
- **Pins** (each is forced by a non-negotiable, a peer range, missing upstream fixes, or the operator):
  - **Node 26** (operator, 2026-11-28; amends CLAUDE.md §Versions).
    - `.nvmrc` becomes `26`, and `engines.node` the **bounded** `"26.x"`. A bound is the point: an open range picks whatever major Vercel defaults to next.
    - `@types/node` becomes `^26`.
    - Node 26 is Active LTS and Vercel's default; by the published schedule it reaches EOL on 2029-04-30.
  - Prisma major 6, held at 6.19.3 (CLAUDE.md).
  - **TypeScript 6** (operator). This is also forced: `typescript-eslint@8.74` peers on `<6.1.0`.
  - **Postgres 17** (operator, 2026-11-28). CLAUDE.md ties it to Neon's major, and `pg_dump` must be at least the server's major.
  - pnpm via `packageManager`, at the latest 10.x. pnpm 11 and 12 are lockfile and config churn with no alert behind them.
- **Gate behaviour must not change:**
  - Deny-by-default; it authenticates and never authorises.
  - Exactly `/`, `/signin(/…)`, `/api/auth(/…)`, `_next/static`, `_next/image` and `favicon.ico` are public.
  - The matcher literal stays byte-identical, anchored exclusions included (lesson `nextjs/anchor-matcher-exclusions`).
  - `requireRole` stays the first statement of every mutating path.
  - No Prisma reaches the gate.
  - Both auth entrypoints keep the lazy `NextAuth(() => …)` form (lesson `nextjs/nextauth-lazy-config`).
- **Sessions survive.** `next-auth` stays `5.0.0-beta.32`, the latest v5, which already peers on `next ^16`. The JWE format, cookie, salt and secret are unchanged.
- **The env-free build stays green in CI**, and the CI check name `ci` stays: it is the required status check on `main`.
- **Backup workflow (C10, as overruled 2026-11-28):** the `backup.yml` rework is deferred to #48, together with the Prisma upgrade, and the workflow stays **disabled** until then. US-001 changes `backup.yml` only to SHA-pin its `uses:` lines, which changes no behaviour, so C7's scan of every workflow holds.
- **Read off the repo, not from defaults:**
  - `next.config.ts` is `{}`, so a Turbopack-default build is safe.
  - The app has no `next/image`, no parallel routes and no `runtime` exports.
  - Every `params` is already a `Promise`, and there is no synchronous `cookies()` or `headers()` (lesson `nextjs/async-params-next-16`).
  - `eslint` is invoked directly, never via `next lint`.
  - TypeScript 6.0.3 against today's tree gives one error, `TS2882` on `import './globals.css'`. Next 16's `types/global.d.ts` declares `module '*.css'`, which clears it.
  - The only server-side `fetch` is Auth.js's Resend provider. It checks `res.ok` and never `statusText`, so Node 26's HTTP/2 `fetch` on Vercel (empty `statusText`) does not affect it.
- **Out of bounds:** the operator's uncommitted `.env.example` edit.

## 3. Proposed design

Rendering and deployment are unchanged: dynamic SSR on Vercel functions in `fra1`. The one structural change is **where the auth gate executes**: from an Edge-runtime `middleware.ts` (deprecated twice over in 16.x) to a Node-runtime `proxy.ts`. Its matcher, callback and session semantics are unchanged. Its secret now arrives through the single `env()` chokepoint.

**One story (US-001), one PR, six bisectable commits:**

1. **Framework.** `next` and `eslint-config-next` 16.4.6; `react` and `react-dom` 19.3.1, with their types. `dev` drops `--turbopack`. The `tsconfig.json` and `next-env.d.ts` edits Next writes on first build are committed as generated.
2. **Gate.**
   - `src/middleware.ts` → `src/proxy.ts`, exporting `proxy`. Its imports are exactly `next-auth` and `@/auth.proxy`. The matcher literal and both of its "cannot see" notes move byte-for-byte.
   - `src/auth.edge.ts` → `src/auth.proxy.ts`, with `proxyAuthConfig()` returning `{ ...authConfig, secret: env().AUTH_SECRET }`. It stays a separate, Prisma-free module, for the same vitest reason as today.
   - `src/middleware.test.ts` → `src/proxy.test.ts`. It exercises the factory against the real `env()` (C1), and adds the lazy-form and Prisma-free import-graph guards (C2).
3. **Toolchain and runtime.**
   - `typescript` 6.0.3.
   - `eslint` 10, with `eslint-config-next`'s native flat config replacing `@eslint/eslintrc` FlatCompat, which is removed. The no-native-`<select>` rule and every ignore carry over verbatim.
   - The `.npmrc` eslint hoist goes only if `pnpm lint` passes without it.
   - New `react-hooks` 7 findings are fixed. Any disable is per-line, with a reason.
   - `vitest` 5.1.2, `jsdom` 31, `@testing-library/jest-dom` 8, and every remaining dev dependency to latest.
   - **Node 26:** `.nvmrc` `26`, `engines.node` `"26.x"`, `@types/node` `^26`. `src/app/health/route.ts` adds `runtime: process.version`; the route is gated.
   - The time-zone suites are run deliberately, because ICU and `Intl` output can move across Node majors.
4. **Runtime dependencies.** Everything else goes to latest (`zod` 4.6.7, `lucide-react`, Radix, `tailwind-merge`, …). Prisma stays at 6.19.3 and `@auth/prisma-adapter` at 2.11.3, which is latest.
5. **Overrides, re-derived from the post-upgrade lockfile.**
   - Delete every override that no longer binds. `sharp` goes, because `next@16.4.6` requests `^0.35.5`; `postcss` and `qs` go if nothing resolves below their floor.
   - Add `effect@<3.22.1 → ^3.22.5` and `deepmerge-ts@<8.0.0 → ^8.0.2`. Each is caret-ceilinged (C6).
   - The ruling verified that `@prisma/config@6.19.3` calls the merger on every config load. So CI's `prisma generate` (postinstall) and `prisma migrate deploy` (`db.integration.test.ts`) exercise `deepmerge-ts` 8 exactly as `vercel-build.sh` does.
   - Every override gets a line in a new `docs/RUNBOOK.md` § "Dependency overrides": advisory, floor, ceiling, removal condition.
6. **CI and docs.**
   - **`ci.yml`:**
     - Actions move to current majors, SHA-pinned with a `# vX.Y.Z` comment: `actions/checkout` v7.0.1, `actions/setup-node` v7.1.0, `pnpm/action-setup` v6.1.1.
     - A new `.github/dependabot.yml` covers `github-actions` only, weekly and grouped. Security updates for npm are already on.
     - Node 26 comes from `.nvmrc`, and pnpm from `packageManager`. The `postgres:17` service is unchanged.
   - **`scripts/matcher-probe.mjs`** asserts exactly one gate across _both_ manifests (C3). The Node proxy's matcher lives at `functions-config-manifest.json` → `functions['/_middleware']` (`next/dist/build/index.js:1639-1647`).
   - **A new post-build gate smoke** (C4) runs `next start` on the env-free Turbopack build.
     - Env is set at step level: four throwaway vars, `AUTH_TRUST_HOST=true`, and a **non-routable `DATABASE_URL`**.
     - It asserts public 200s; gated 307s **carrying `callbackUrl`**, which only the proxy emits (the layout's `requireRole` redirect is bare); valid-JWT and wrong-secret JWT behaviour on `/health`; and a boot without `AUTH_SECRET` that 5xxs.
     - This proves the gate's _code path_ end to end in CI. Whether Vercel injects `AUTH_SECRET` into the proxy function is still proved only after promote.
   - **New repo-level tests** for C6 (override shape), C7 (every `uses:` SHA-pinned in every workflow) and C9 (one bounded Node major everywhere).
   - **Docs:**
     - CLAUDE.md: retire the second env carve-out, "middleware" → "proxy", Next 16, Node 26 with bounded `engines`.
     - `docs/DESIGN.md`: the stack row and security constraint 1.
     - The `README.md` line 42 wording.
     - `docs/DPA-TRANSFER-NOTE.md`, per C8.
     - The code comments naming "middleware".

```mermaid
flowchart LR
  B[Browser] --> V[Vercel routing]
  V -->|before: Edge isolate, nearest PoP| M["middleware.ts (edge, deprecated)"]
  V -->|after: Node function, region per C8| P["proxy.ts (nodejs, fixed)"]
  P -->|"proxyAuthConfig(): env().AUTH_SECRET"| J{JWT session?}
  J -->|no, gated path| S["307 → /signin?callbackUrl=…"]
  J -->|yes, or public path| A["App routes, fra1"]
  A -->|"requireRole(): role read from DB"| DB[(Neon eu-central-1)]
  P -. "never imports Prisma (C2)" .- DB
```

### Data model changes

None. With no migration, ADR-002's migrate step is a no-op on this deploy.

### Contract changes

No external contract. These internal seams move: `src/middleware.ts` → `src/proxy.ts`, `edgeAuthConfig` → `proxyAuthConfig`, and the manifest the probe reads. The session cookie format is unchanged.

### Migration and rollout

1. **Before merge.**
   - `backup.yml` is still disabled, and this PR changes it only by SHA-pinning its `uses:` lines (C10, as overruled).
   - The PR body records production's **current** Node major, from the last production build log (C9).
   - It records the proxy's execution region, from the preview deployment's platform listing, with today's edge middleware as the control (C8).
   - It records zero hits for the build-artefact secret grep (C5).
2. **Merge.** The Vercel production build runs: the migrate step is a no-op, then `pnpm build`.
3. **Post-promote, on production, in this order.** A preview cannot verify the gate, because Deployment Protection 302s every path.
   - The build log's Node line reads 26.x.
   - `/` and `/signin` return 200.
   - `/assets`, `/admin/users`, `/me/assignments` and `/health` return 307 to `/signin?callbackUrl=…`.
   - The operator's existing session loads `/assets` without re-signing in, which proves sessions survived and `AUTH_SECRET` reaches the proxy.
   - A signed-in `/health` reports `runtime: v26.*`. That describes the route function; the proxy's runtime and region come from the build log and C8.
   - The runtime-log region of a proxy invocation matches C8.
4. **Rollback.** Instant rollback is mechanically safe: no schema change, and the JWT format is unchanged. But it returns production to `next` 15.5.22 and its critical advisories, so **fix forward** unless the gate is failing open. A gate failing closed is not a reason to roll back.

## 4. Options considered

**V — version line**

| Option          | Summary                                                       | The trade-off that decided it                                                                                                                                |
| --------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **V1 — chosen** | Next 16.4.6; everything else to latest within the stated pins | Clears every alert, and every pin has a stated reason.                                                                                                       |
| V2              | Stay on Next 15.5.29+                                         | Smallest diff, and it clears all 18 `next` alerts. But it is not what the operator asked for, and it defers both 16.x deprecations to a second T3.           |
| V3              | Absolute latest: Prisma 7 / 8-rc, TypeScript 7, pnpm 12       | Prisma 7 breaks the pin and still ships vulnerable `effect`. TypeScript 7 breaks `typescript-eslint`'s peer range. pnpm 12 is churn with no alert behind it. |

**G — the gate under Next 16 (advisor: G1 confirmed)**

| Option          | Summary                                                                                                               | The trade-off that decided it                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **G1 — chosen** | `proxy.ts` on Node, with the matcher byte-identical, a Prisma-free lazy factory, the probe re-pointed, and a CI smoke | The migration is inevitable, and this review is already paid for. Node is what `next start` runs, so CI can exercise the gate's code path. |
| G2              | Keep edge `middleware.ts`                                                                                             | Smallest gate diff, but it sits on two deprecated surfaces, in the Edge-only advisory class, and costs a second T3 when removal lands.     |
| G3              | The `middleware-to-proxy` codemod alone                                                                               | The upgrade checklist forbids it ("not blindly renamed"), and it leaves the probe on the wrong manifest.                                   |

**S — how the proxy obtains `AUTH_SECRET` (advisor: S1 confirmed)**

| Option          | Summary                                                                                | The trade-off that decided it                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **S1 — chosen** | `proxyAuthConfig()` reads `env().AUTH_SECRET`; CLAUDE.md's second carve-out is retired | The carve-out existed because the edge could not host `env()`. Blast radius is unchanged: the advisor traced every `(app)` route to `requireRole → auth() → authOptions() → env()`. The only paths newly affected are `/health` and unmatched 404s, which now 500 when a non-secret var is missing; `/health` is gated and is not a liveness probe. `server-only` is aliased to the empty module for the proxy layer under webpack (verified). Under Turbopack it is empirical, and C4 proves it loudly. |
| S2              | Keep the literal `process.env.AUTH_SECRET` read and reword the carve-out               | Keeps an exception whose reason has gone. It is the fallback only if C4 fails on the Turbopack build.                                                                                                                                                                                                                                                                                                                                                                                                    |

**N — Node major (operator decision, 2026-11-28)**

| Option          | Summary                                | The trade-off that decided it                                                                                                                                                                                                                                                                                                   |
| --------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **N1 — chosen** | `26.x`, bounded, everywhere (C9)       | Active LTS and Vercel's default, and very likely what production already runs. The bounded range makes CI test the major production runs. The one con: Prisma 6.19 predates Node 26 and does not list it as tested. Its engine is Node-API (ABI-stable), and CI's real-DB suite, `generate` and `migrate deploy` all run on 26. |
| N2              | `24.x`, bounded                        | The advisor's preference, because it sits inside Prisma 6's release window. But it is Maintenance LTS (EOL 2028-04-30), and if production is on 26 it would be a runtime _downgrade_ under the gate.                                                                                                                            |
| N3              | An open range (`>=24`, today's `>=22`) | Rejected outright. Vercel resolves it to its newest major, which is the drift in § 1.                                                                                                                                                                                                                                           |

Contested choices recorded as ADRs: **ADR-003** — auth gate on the Node proxy; env carve-out retired; Node major bounded at 26.

## 5. Security review

- **Surface touched:**
  - auth: gate runtime, file and secret path;
  - secrets: the `AUTH_SECRET` read and build artefacts;
  - supply chain: dependencies, overrides, Actions;
  - PII residency: the proxy decrypts the session JWT.
- **Threats considered:**
  1. **The gate opens a path in the move.** Matcher drift, a Turbopack compilation change, or `basePath`. → The matcher literal is byte-identical, and the compiled-manifest probe asserts exactly one gate (C3). A proxy with no matcher compiles to `^.*$`, which gates `/` and fails the probe.
  2. **The gate silently goes anonymous (#14 class).** → The factory throws by name (C1). The CI smoke runs valid-secret, wrong-secret and absent-secret cases (C4). After promote, the operator's session check.
  3. **A fallback secret** (`?? "dev-secret"`, `.default(…)` in `env.ts`). → Behavioural tests against the real `env()`, red-proved (C1).
  4. **Prisma or the DB reaching the gate**, a per-request DB amplifier. → An import-graph guard (C2), and the smoke runs with a non-routable `DATABASE_URL` (C4).
  5. **A secret baked into a build artefact**, on the first production Turbopack build. → A sentinel grep across all of `.next/` (C5).
  6. **Session invalidation at deploy.** Avoided: `next-auth` is unchanged.
  7. **Server Actions coverage.** These are POSTs to their page's route, so the same matcher covers them, and `requireRole`-first is unchanged.
  8. **The unauthenticated image optimiser.** `/_next/image` is public by matcher. Its RCEs are patched at ≥16.4.5. There is no `images` config and no `next/image` use.
  9. **Supply chain.** Floor-only overrides adopt unreviewed majors (C6). Mutable Action tags (C7). Dev-scope alerts are treated as real, because developer machines hold production credentials.
  10. **JWT residency.** Auth.js's default token carries `name`, `email` and `picture`. The edge gate decrypts it at the nearest PoP, which the DPA note (Vercel = `fra1`) does not list, so this is a likely pre-existing gap. → Settled **before merge** from platform evidence, with today's edge middleware as the control (C8). If it is `fra1`, the DPA note records that the gap closed. If not, no merge until the region is pinned or the note is reviewed.
  11. **Spoofed `x-middleware-*` headers** (optional, non-gating). 16.4.6 strips them on ingress. A no-cookie `/health` carrying them should still 307.
- **Tenant scoping:** single-tenant and unchanged. Roles are read from the DB per request, never from the JWT.
- **Secrets handling:**
  - `AUTH_SECRET` stays a sensitive Production env var in Vercel. Only its read path changes (S1).
  - CI smoke values are generated per run, set at step level, and never stored or echoed.
  - No rotation.
- **Advisor ruling (2026-11-28):** GO-WITH-CONDITIONS — G1, S1, ADR-003 required. Each condition lands as a § 6 invariant or a US-001 criterion, never as a separate list:
  - **Cross-cutting, → § 6:** C3 one gate across both manifests; C4 the post-build gate smoke; C6 caret-ceilinged overrides; C7 SHA-pinned Actions in every workflow; C9 one bounded Node major everywhere.
  - **Story-specific, → US-001:** C1 secret path through the real `env()`; C2 lazy form and a Prisma-free import graph; C5 no secret in build artefacts; C8 residency settled pre-merge; C10 `backup.yml` stays disabled and gets SHA pins only (as overruled, below).
  - **Operator overrule, recorded:** Node 26 instead of the advisor's preferred 24, for the reasons in § 4 N. C9 is major-agnostic and binds `26`.
  - **Operator overrule of C10, recorded 2026-11-28.**
    - The advisor's C10 put a backup hotfix on `main` before US-001, and kept `backup.yml` out of US-001's diff entirely.
    - The operator deferred the backup rework to #48, with the Prisma upgrade.
    - C10's urgency rested on the workflow running. It is disabled, with no stored artifacts.
    - Holding US-001 for #48 would leave the critical `next` advisories live for the whole of the DB work.
    - US-001 therefore SHA-pins `backup.yml`'s `uses:` lines and changes nothing else, so I4 stays whole.
  - **Residual risk, accepted:**
    - Vercel's injection of `AUTH_SECRET` into the proxy is proved only after promote.
    - Rollback re-exposes the critical `next` advisories.
    - S1's Turbopack behaviour is proved empirically (C4), not by documentation.

Approved by the operator on 2026-11-28, before any story was written.

## 6. Invariants

Testable statements that hold across **every** story in § 7. `/ship` inherits each as an acceptance criterion by id, and every story's plan cites all of them — there is no per-story subset, because a subset is where an invariant is quietly dropped. Keep them few (three to seven) and genuinely cross-cutting; a constraint that binds one story is a criterion on that story. Each finishes the sentence "fails when someone ___".

- [ ] **I1 — Exactly one auth gate, proved against the compiled build (C3).** After every CI build, `pnpm matcher:probe` asserts all of the following, and a missing manifest fails it:
  - `middleware-manifest.json`'s `middleware` is empty;
  - `functions-config-manifest.json` has exactly one `functions['/_middleware']` entry with `runtime === 'nodejs'` and exactly one matcher;
  - under that matcher, `/` is the only public path in the brute-forced short-path space;
  - every `EXPECTED_PUBLIC` route stays public, and every `MUST_STAY_GATED` route stays gated.

  Fails when someone deletes or edits `config.matcher`, reintroduces a `middleware.ts`, sets a `basePath`, or Next changes how it compiles matchers.

- [ ] **I2 — The gate's code path is proved end to end on every CI run (C4).** A post-build step runs `next start` on the env-free build. Its env is set **at step level only**: the four app vars with throwaway per-run values, `AUTH_TRUST_HOST=true`, and a non-routable `DATABASE_URL`. It asserts:
  - `/` and `/signin` return 200;
  - with no cookie, `/assets`, `/admin/users`, `/me/assignments` and `/health` return 307 with `Location` path `/signin` **and `callbackUrl` equal to the requested URL**;
  - `/health` with a JWT minted from the run's secret returns 200, and with a different secret returns 307 with `callbackUrl`;
  - a second boot without `AUTH_SECRET` makes `/health` return 5xx, never 200 and never 307.

  Fails when someone deletes the proxy, gives the factory a constant or fallback secret, lets the gate open a DB connection, drops the `callbackUrl` assertion (the layout's `requireRole` backstop then satisfies a bare 307), or moves the smoke env to job level.

- [ ] **I3 — Every dependency override is ceilinged and justified (C6).** A test parses `package.json`. Every `pnpm.overrides` value must be a caret range `^x.y.z`, and every override key must appear in `docs/RUNBOOK.md` § "Dependency overrides", with its advisory, floor, ceiling and removal condition. Fails when someone writes an exact pin (`0.35.3`, `8.0.2`), an open floor (`>=8.0.2`), or an override with no runbook line.
- [ ] **I4 — Every GitHub Action is SHA-pinned (C7).** A test asserts that every `uses:` in **every** file under `.github/workflows/` is `owner/repo@<40-hex>`, followed by a `# vX.Y.Z` comment, and that `.github/dependabot.yml` covers the `github-actions` ecosystem. Fails when someone adds or reverts any action, in any workflow, to a tag or branch ref.
- [ ] **I5 — One bounded Node major everywhere (C9).** A test asserts that these all agree on one major, today 26:
  - the `.nvmrc` major;
  - `engines.node`, which may only be `26.x`, `^26.…` or `~26.…`;
  - the `@types/node` caret major;
  - `process.versions.node` at test time.

  No workflow may hard-code `node-version`. Fails when someone widens `engines` to an open range (`>=`, `*`, `||`), pins a different Node in CI, or bumps one of the four alone.

## 7. Stories

Each story is buildable by `/ship … story: <id>` without further clarification: one tier, testable criteria, explicit dependencies, sized to one plan page. Ids continue the project's own sequence — allocated with `story-ids.mjs`, never guessed, because the backlog marker is per id across the whole repository. A story with a user-visible surface is flagged in its Notes with `→ /design before /ship`; this spec designs no screen.

| ID     | Story                                                                        | Tier | Depends on | Status |
| ------ | ---------------------------------------------------------------------------- | ---- | ---------- | ------ |
| US-001 | Next 16, Node 26, every dependency current and every Dependabot alert closed | T3   | —          | Todo   |

**Waves:** A = US-001. `backup.yml` stays disabled until #48 (§ 9), and that does not gate this wave (C10, as overruled).

---

### US-001 — Next 16, Node 26, every dependency current and every Dependabot alert closed

**Value:** As the operator of a public, internet-facing asset register, I can run on a supported framework and runtime with zero open Dependabot alerts, and with an auth gate that CI exercises end to end. Critical unauthenticated advisories stop being live in production, and the runtime CI tests is the runtime production runs.

**Suggested tier:** T3 — moves the deny-by-default auth gate and its secret path, and retires a CLAUDE.md non-negotiable carve-out (ADR-003).

**Acceptance criteria**

- [ ] The following resolve in the lockfile:
  - `next` and `eslint-config-next` 16.4.6; `react` and `react-dom` 19.3.1;
  - `typescript` 6.0.x; `eslint` 10.x; `vitest` 5.1.x; `jsdom` 31.x; `@testing-library/jest-dom` 8.x; `zod` ≥ 4.6.6;
  - every other direct dependency at its latest.
- [ ] `pnpm outdated` lists only the stated pins, each with its reason in the PR body: Prisma 6.19.3; TypeScript 6; `@types/node` `^26`; pnpm 10.x via `packageManager`.
- [ ] After merge, `main` has **zero open Dependabot alerts** on both manifests.
  - Alerts close because the vulnerable version is gone, verified by audit against the post-upgrade lockfile.
  - Any dismissal carries lockfile evidence (lesson `tooling/audit-from-the-lockfile`).
  - PR #43 is closed as superseded.

- [ ] Overrides are re-derived from the post-upgrade lockfile:
  - `sharp`, `postcss` and `qs` are deleted unless a requester still resolves below the floor;
  - `effect@<3.22.1 → ^3.22.5` and `deepmerge-ts@<8.0.0 → ^8.0.2` are added;
  - `prisma generate` (postinstall) and `prisma migrate deploy` (real-DB suite) run green on them in CI;
  - each override has its `docs/RUNBOOK.md` line (I3).

- [ ] `.nvmrc` is `26`, `engines.node` is `"26.x"` and `@types/node` is `^26` (I5).
- [ ] `src/app/health/route.ts` returns `runtime: process.version`.
- [ ] Before merge, the PR body records production's **current** Node major, read from the last production build log.

- [ ] `src/proxy.ts` exports `proxy`, and its imports are exactly `next-auth` and `@/auth.proxy`.
  - Its matcher literal is byte-identical to the one in today's `src/middleware.ts`.
  - `src/middleware.ts` and `src/auth.edge.ts` no longer exist.
  - The build prints no `middleware` deprecation warning.
- [ ] **C1 — the secret comes through the real `env()`.** `src/proxy.test.ts` calls `proxyAuthConfig()` against the real `env()`.
  - It runs `vi.resetModules()` and a dynamic import before every case, and populates the other three vars.
  - It keeps all four existing assertions: throws naming `AUTH_SECRET`; passes the secret through; never yields a truthy secret when it is absent; does not mutate `authConfig`.
  - Red-proved three ways: `.default("dev-secret")` in `env.ts`; `process.env.AUTH_SECRET || "dev-secret"`; `Object.assign(authConfig, …)`.
- [ ] **C2 — lazy factory form, and no Prisma anywhere in the gate's imports.**
  - The source-shape test, retargeted at `src/proxy.ts`, asserts `NextAuth(proxyAuthConfig)` is present, and that `NextAuth(proxyAuthConfig())` and `NextAuth(authConfig)` are absent.
  - A new test imports `src/auth.proxy.ts` with `@prisma/client`, `@/lib/db` and `@/auth` mocked to throw on load.
  - Red-proved two ways: `NextAuth(proxyAuthConfig())`; `import "@/lib/db"` added to `src/auth.config.ts`.
- [ ] **C5 — no secret baked into the build.** `AUTH_SECRET=<random sentinel> pnpm build`, then a grep of all of `.next/` (including `static/`), finds zero hits, recorded in the PR. Red-proved via a temporary `env: { AUTH_SECRET: … }` in `next.config.ts`.
- [ ] **C8 — where the gate runs is settled before merge.**
  - Read the proxy's execution region from the **preview** deployment's platform listing (dashboard or `vercel inspect`), or from a runtime-log region, with today's production edge middleware as the control.
  - If it is `fra1`: `docs/DPA-TRANSFER-NOTE.md` gains a line saying the gate decrypts the JWT in `fra1`.
  - Otherwise: no merge until the region is pinned, or the note is reviewed under its "region move" clause.
  - After promote, confirm it from the runtime-log region. Read the function segment of `x-vercel-id`, not its ingress PoP.

- [ ] **Lint.**
  - ESLint 10 runs on `eslint-config-next`'s native flat config, and `@eslint/eslintrc` / FlatCompat are removed.
  - The no-native-`<select>` rule still fires: `test/no-native-select.test.ts` stays green.
  - Any `react-hooks` 7 disable is per-line, with a reason.
  - The `.npmrc` eslint hoist is removed only if lint passes without it.
- [ ] **`ci.yml`.**
  - Actions are at checkout v7.0.1, setup-node v7.1.0 and pnpm/action-setup v6.1.1, SHA-pinned (I4).
  - `.github/dependabot.yml` covers `github-actions` (weekly, grouped).
  - The matcher probe is re-pointed (I1), and the gate smoke step is added (I2).
  - The job's id and display name stay `ci`.
- [ ] **C10 — `backup.yml` stays disabled and gets SHA pins only** (operator overrule, 2026-11-28, of "backup hotfix first").
  - This PR's only change to `.github/workflows/backup.yml` is SHA-pinning its `uses:` lines (`actions/upload-artifact` → v7.0.2), so I4's all-workflows scan is green. The file's diff touches no other line.
  - After merge, the workflow's state is still disabled (`gh api …/actions/workflows`).
  - The PR body records the overrule against the advisor's original wording.
- [ ] CI is fully green: lint, typecheck, unit plus real-DB tests on Node 26, the env-free build, the probe and the smoke. The time-zone suites pass, and are not skipped.

- [ ] Docs are updated:
  - CLAUDE.md: the second env carve-out is retired, "middleware" becomes "proxy", Next 16, and Node 26 with bounded `engines`;
  - `docs/DESIGN.md`: the stack row and security constraint 1;
  - `README.md` line 42, and the source comments that name "middleware".
- [ ] ADR-003 is committed with the change, and its status flips to accepted on merge.
- [ ] Every condition C1–C10 is answered one by one in the PR body. Every guard a condition names is red-proved by deleting the production line it defends (CLAUDE.md §Process).
- [ ] The post-promote checks run in the § 3 rollout order, and are recorded on the PR.

**Out of scope for this story:** Prisma 7 and its driver-adapter migration; pnpm 11/12; any Postgres major change; any change to `backup.yml` beyond its SHA pins (that is #48);
enabling React Compiler or Cache Components "while we're here" (the Next 16 checklist warns against it); `next/image` configuration;
making `/health` public or a liveness probe; the AM-06 PWA.

**Dependencies:** the operator's Vercel access, for the C8 region evidence and the current-Node build log;
local Node ≥ 26, since `jsdom` 31 and `vitest` 5 require it (the operator's local Node is 24.14 today); local Docker Postgres 17 for the real-DB suite.

**Notes:** Size: a large single story, by the operator's decision; the advisor found no concrete hazard in keeping it whole, and the six bisectable commits in § 3 are the plan's task spine.
Files: `package.json`, `pnpm-lock.yaml`, `.nvmrc`, `.npmrc`, `eslint.config.mjs`, `tsconfig.json`, `next-env.d.ts`; new `src/proxy.ts`, `src/auth.proxy.ts` and `src/proxy.test.ts`, replacing `src/middleware.ts`, `src/auth.edge.ts` and `src/middleware.test.ts`;
`src/app/health/route.ts`; `scripts/matcher-probe.mjs`, a new `scripts/gate-smoke.mjs` and a new `test/repo-config.test.ts` (I3–I5); `.github/workflows/ci.yml` and `.github/dependabot.yml`;
CLAUDE.md, `docs/DESIGN.md`, `docs/RUNBOOK.md`, `docs/DPA-TRANSFER-NOTE.md`, `docs/adr/ADR-003-*.md` and `README.md`. `src/lib/env.ts` must stay unchanged: any edit there is a C1 red flag.
Lesson domains: nextjs (`anchor-matcher-exclusions`, `nextauth-lazy-config`, `async-params-next-16`, `next-dev-origin-403`, and `edge-env-literal-access`, which no longer binds after this story; `/retro` updates the card);
tooling (`overrides-need-a-ceiling`, `audit-from-the-lockfile`, `hook-globs-vs-ci-steps`, `eslint-flat-config-globs`); prisma-postgres (`prisma-cli-autoloads-env`: always pass an explicit local `DATABASE_URL`);
process (`verify-plan-facts-against-repo`, `known-red-baseline`).
Invariants most at risk: I2 (the smoke must tell the proxy apart from the layout backstop), I1 (the probe now spans two manifests), I5 (Vercel reads `engines`).
Traps (memory `asset-mgt-verification-traps`): a Vercel preview cannot verify auth; `env -i pnpm build` does not prove the env chokepoint, CI does; a sandboxed local `pnpm test` skips the real-DB suites, so CI is the proof; git, docker and psql need the sandbox off in this repo.
No user-visible surface (`/health` only gains a JSON field), so there is no `/design` step.

Approved by the operator on 2026-11-28.

## 8. Verification plan

These are the checks that prove the whole change. No single criterion proves it on its own. Every invariant has a check that a deliberate breakage turns red, and each red-proof is recorded in the PR body.

- [ ] **I1:** `pnpm matcher:probe` runs after the CI build and reads both manifests. **Red:** delete `config.matcher` (the `^.*$` default gates `/`), or rename `src/proxy.ts` back to `src/middleware.ts`.
- [ ] **I2:** the `next start` gate smoke runs in the `ci` job, with step-scoped env and a non-routable `DATABASE_URL`. **Red** in three ways:
  - delete `src/proxy.ts`: no-cookie `/health` returns 200, and `/assets` loses `callbackUrl`;
  - give the factory a constant secret: the valid/wrong JWT pair goes wrong;
  - give it a fallback secret: the no-secret boot returns 307 instead of 5xx.
- [ ] **I3, I4, I5:** `test/repo-config.test.ts` runs in `pnpm test`. **Red** on each, in turn:
  - an exact or floor-only override, or one with no RUNBOOK line;
  - a tag-pinned `uses:` in any workflow;
  - `engines.node: ">=26"`, or a hard-coded `node-version` in CI.
- [ ] **Real DB on Node 26 — only CI's service container counts.** CI's Postgres 17 service on Node 26 must show `prisma generate`, `prisma migrate deploy` and every `*.integration.test.*` suite passing. Local runs are not evidence: sandboxed runs skip the real-DB suites, and unsandboxed runs fail on the local baseline (memory `asset-mgt-verification-traps`).
- [ ] **Dependabot:** after merge, `gh api repos/{owner}/{repo}/dependabot/alerts?state=open` returns 0 across both manifests. If any survive, each is dismissed with lockfile evidence, never in bulk.
- [ ] **Pre-merge evidence, recorded in the PR body:**
  - C5: a sentinel grep across `.next/` finds no hits, and a hit appears under the `next.config.ts` control;
  - C8: the proxy region from the preview's platform listing, with today's production edge middleware as the control;
  - C9: production's current Node major, from the last production build log.
- [ ] **Post-promote on production, in the § 3 order:**
  - the build log shows Node 26.x;
  - public pages return 200;
  - gated pages return 307 with `callbackUrl`;
  - the operator's existing session survives;
  - `/health` reports `runtime: v26.*`;
  - the proxy's runtime-log region matches C8.

  Hobby keeps logs for one hour, so check live.

## 9. Out of scope

- **The `backup.yml` rework**, tracked in #48 together with the Prisma upgrade: encrypted dumps, a digest-pinned image, a restore drill and a staleness alert. The workflow stays disabled until then, and US-001 only SHA-pins it (C10, as overruled).
- **Prisma 7.** Driver adapters and `prisma.config.ts`. It needs its own ADR and touches the AM-10 advisory-lock connection pinning; until then, Prisma stays on major 6 (CLAUDE.md). Tracked in #48.
- **pnpm 11/12**, and **any Postgres major change.** Postgres is coupled to Neon and to `pg_dump`.
- **React Compiler and Cache Components.** The Next 16 checklist warns against enabling them merely to complete an upgrade.
- **Pinning `scripts/import-assets.ts` to one connection** (AM-10 `DESIGN.md` §8). Unrelated, and tracked there.
- **The studio lesson card `nextjs/edge-env-literal-access`.** It no longer binds this repo after US-001; `/retro` updates it.
- **The roadmap's future Dockerfile** (M1.1, drafted as "Node 22"). When it lands, it follows I5's Node major, not its draft.
- **Dependabot npm version-update PRs.** Security updates stay on; version updates for npm are a separate decision.
