# ADR-003 — Auth gate on the Node proxy; env carve-out retired; Node major bounded at 26

- **Status:** accepted, by the merge of US-001 (`next16-dependency-refresh`), which implements it. Proposed 2026-11-28, when the operator approved the design (gate 1).
- **Date:** 2026-11-28
- **Tier:** T3: the auth gate's runtime and secret path, PII residency, and the supply chain.
  - Advisor ruling, 2026-11-28: **GO-WITH-CONDITIONS**, G1 and S1, conditions C1–C10. C10 was later overruled by the operator, 2026-11-28; see Conditions.
  - The Node major is an **operator overrule** of the advisor's preference, recorded under Decision.
- **Amends:** ADR-001, in three places:
  - "Next.js 15";
  - "JWT sessions with split edge/Node config";
  - the Node 22 implied by `.nvmrc`.

  ADR-001 is not edited. Where the two disagree, this record governs.

- **Deciders:** Kelvin (operator) + advisor
- **Design:** [`TECH-SPEC.md`](../features/next16-dependency-refresh/TECH-SPEC.md) §3–§5

## Context

The repository is public and the app faces the internet. On 2026-11-28, 47 Dependabot alerts were open against `main`. Three of them were critical `next` 15.5.22 advisories, including unauthenticated RCE in the image optimiser, a path the matcher leaves public by design. Every `next` advisory is patched only at ≥16.4.5.

Next 16 deprecates both the `middleware` file convention and the Edge runtime. `proxy.ts` runs on Node, and its runtime cannot be configured (16.4.6 docs, `proxy.md` §Runtime). So the framework has set a removal date for ADR-001's split edge/Node config. Moving the gate inside the T3 review that this upgrade already requires means paying for that review once.

Two settled rules rested on the edge:

- **The env carve-out.** CLAUDE.md §Env chokepoint allowed a literal `process.env.AUTH_SECRET` read in `src/middleware.ts`, the app's only inline read of required config. The reason was that the edge could not host `env()`, which imports `server-only` and zod-parses all of `process.env`.
- **The Node version.** `engines.node: ">=22"` was read as "Node 22". But Vercel maps an open range to its newest major. So production has very likely been running Node 26, while CI (`.nvmrc` = 22) tested 22.

## Decision

1. **The gate.** We will run the deny-by-default gate as `src/proxy.ts` on the Node runtime.
   - The matcher literal stays byte-identical.
   - The lazy `NextAuth(() => …)` factory lives in a separate, Prisma-free `src/auth.proxy.ts`.
2. **The secret.** That factory reads `AUTH_SECRET` through `env()`.
   - CLAUDE.md's second carve-out is retired, and `env()` is again the only read path for required config in the app (everything Next builds, under `src/`), with no exceptions.
   - The CLIs under `scripts/` run outside Next and keep reading their own variables from `process.env`, because `env()` parses the app's auth variables, which no CLI has any business requiring. This record does not change them.
   - Reintroducing edge middleware does not bring the carve-out back. That would need a new ruling.
3. **The Node major.** We will bound it at `26.x` in four places: `.nvmrc`, `engines.node`, the `@types/node` caret major and CI.

**Node 26 is an operator overrule** (Kelvin, 2026-11-28). The advisor preferred `24.x`, because Prisma 6.19, which this repo pins, was released before Node 26 existed. The operator chose 26 for four reasons:

- it is Active LTS and Vercel's default;
- production very likely runs it already, so 24 would downgrade the runtime under the gate;
- Prisma's query engine is Node-API, so it is ABI-stable across Node versions;
- CI's real-DB suite, `prisma generate` and `prisma migrate deploy` all run on 26.

The advisor's concern is carried under Consequences, not withdrawn.

## Options Considered

| Option                     | Summary                                        | The trade-off that decided it                                                                                                                              |
| -------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **G1 — chosen**            | Gate on Node `proxy.ts`                        | The move is forced, and this review is already paid for. `next start` runs Node, so CI can exercise the gate (C4).                                         |
| G2                         | Keep edge `middleware.ts`                      | Smallest diff. But it sits on two deprecated surfaces and costs a second T3 when removal lands.                                                            |
| **S1 — chosen**            | The proxy reads `env().AUTH_SECRET`            | The carve-out existed because of the edge. Blast radius is unchanged: every `(app)` route already parses all four vars via `requireRole → auth() → env()`. |
| S2                         | Keep the literal read; reword "edge" → "proxy" | Keeps an exception that no longer has a reason. It is the fallback only if C4 fails under Turbopack.                                                       |
| **N1 — chosen (operator)** | `26.x`, bounded                                | Active LTS, Vercel's default, and likely what production already runs. It is outside Prisma 6.19's release window; the evidence is CI on 26.               |
| N2 (advisor)               | `24.x`, bounded                                | Inside Prisma 6's window. But it is Maintenance LTS (EOL 2028-04-30), and likely a runtime downgrade under the gate.                                       |
| N3                         | An open range (`>=22`, `>=24`)                 | Rejected. Vercel resolves it to its newest major, which is the drift this ADR closes.                                                                      |

## Consequences

- **Positive:**
  - The app has one env chokepoint with no exceptions. The rule an engineer must remember in `src/` shrinks to "go through `env()`".
  - The gate leaves both deprecated surfaces and the Edge-only class of advisories.
  - CI boots the gate and exercises its code path for the first time (C4).
  - CI tests the Node major that production runs (C9).
  - The session JWT carries name and email. If the proxy runs in `fra1` (C8), that JWT is decrypted inside the region the DPA note lists. That closes a gap that very likely exists today, where the edge decrypts it at the nearest Vercel PoP.
- **Negative:**
  - Every gated request is now a Node function invocation. That brings cold starts, and each one counts against the Hobby plan's invocations.
  - The proxy needs all four required vars. If a non-secret var is missing, `/health` and unmatched gated paths return 500 instead of 307.
  - S1 depends on Turbopack resolving `server-only` to the empty module in the proxy context. That mapping lives in the native binary, not in any documentation, and any Next minor can change it. So C4 is a permanent CI step, not a one-off.
  - Whether Vercel injects `AUTH_SECRET` into the proxy function can be proved only after promote.
  - Node 26 is outside Prisma 6.19's release window. CI on 26 covers `generate`, `migrate deploy` and the real-DB suite, but that is not a vendor support statement. The gap lasts until the Prisma major moves.
  - `26.x` will not follow Vercel's default. Each LTS step is a deliberate bump of four values, and C9 enforces it.
  - On Vercel, Node 26's `fetch` over HTTP/2 returns an empty `statusText`.
    - The only server-side `fetch` today is Auth.js's Resend provider (`@auth/core` 0.41.3). It checks only `res.ok` (verified 2026-11-28).
    - New server-side code must not branch on `statusText`.
- **Reversibility:** costly.
  - Mechanically, going back is cheap. Vercel has instant rollback, there is no schema change, and the JWT format is unchanged. S and N each revert in a few lines, with their guards in git history.
  - But every route back costs something. Rollback returns production to `next` 15.5.22 and its critical advisories, so fix forward unless the gate is failing open.
  - Reverting G puts the gate back on deprecated edge middleware. That route closes for good once Next removes edge middleware.

## Conditions

The full text, red-proofs and scope are in TECH-SPEC §5: cross-cutting conditions become §6 invariants, and story-specific ones become US-001 criteria. The T3 gate is met only when each condition is answered one by one in the PR body.

- [ ] **C1** — `src/proxy.ts`'s test calls `proxyAuthConfig()` against the real `env()`. The module cache is reset for each case, and `DATABASE_URL`, `AUTH_RESEND_KEY` and `AUTH_EMAIL_FROM` are set. Adding `.default("dev-secret")` to `AUTH_SECRET` in `src/lib/env.ts` turns it red.
- [ ] **C2** — `src/proxy.ts` passes `proxyAuthConfig` to `NextAuth` without calling it. `src/auth.proxy.ts` imports cleanly with `@prisma/client`, `@/lib/db` and `@/auth` mocked to throw. Adding `import "@/lib/db"` to `src/auth.config.ts` turns it red.
- [ ] **C3** — `scripts/matcher-probe.mjs` fails unless `middleware-manifest.json` declares no middleware and `functions-config-manifest.json` has exactly one `/_middleware` entry, with `runtime: 'nodejs'` and one matcher. Deleting `config.matcher` turns it red.
- [ ] **C4** — the `ci` job boots `next start` on the env-free build. Its env is step-scoped, with a non-routable `DATABASE_URL`. It asserts:
  - the public pages return 200;
  - gated paths with no cookie, `/health` included, return 307 to `/signin` with a `callbackUrl`;
  - a valid-secret JWT gets 200 and a wrong-secret JWT gets 307;
  - a boot without `AUTH_SECRET` returns 5xx, never 307 or 200.

  Deleting `src/proxy.ts` turns it red.

- [ ] **C5** — the PR body records zero hits for a sentinel `AUTH_SECRET` across all of `.next/` after a build with it set. It also records a hit under the `next.config.ts` `env` control.
- [ ] **C6** — a test asserts that every `pnpm.overrides` value is `^x.y.z`; an exact or floor-only value turns it red. The PR body records a clean audit of the post-upgrade lockfile, or a dismissal with lockfile evidence for each remaining finding.
- [ ] **C7** — a test asserts that every `uses:` in every `.github/workflows/*.yml` is pinned to a 40-hex SHA with a `# vX.Y.Z` comment; a tag ref turns it red. `.github/dependabot.yml` covers `github-actions`.
- [ ] **C8** — before merge, the PR body records where the proxy executes, from a platform-owned source on the preview deployment, with today's edge middleware as the control. Any region other than `fra1` blocks the merge until the region is pinned or the DPA note is reviewed.
- [ ] **C9** — a test asserts that `.nvmrc`, a bounded `engines.node` (`26.x`), the `@types/node` caret major and `process.versions.node` all name major 26; `">=26"` turns it red. The PR body records production's Node major before merge. After promote, `/health` `runtime` starts with `v26.`.
- [ ] **C10** — _(operator overrule, 2026-11-28. The advisor's original wording: the backup hotfix is on `main` before this PR merges, and this PR's diff does not touch `backup.yml`.)_ This PR's only change to `.github/workflows/backup.yml` is SHA-pinning its `uses:` lines. The workflow stays disabled until #48, and the overrule is recorded in the PR body.
