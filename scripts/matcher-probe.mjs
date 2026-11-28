#!/usr/bin/env node
/**
 * Proxy matcher probe — the negative control for the public-route gate.
 * T3 advisor condition 7 (2026-08-30); exactly one gate across both manifests,
 * condition C3 (2026-11-28, TECH-SPEC next16-dependency-refresh I1).
 *
 * WHY THIS EXISTS, given src/proxy.test.ts already guards the matcher.
 *
 * That suite reads the matcher literal out of the source and compiles it with
 * plain `RegExp`. Two things are therefore invisible to it, and both change
 * what production gates while every assertion keeps passing:
 *
 *   1. `basePath` is prepended to the matcher unconditionally by Next, with no
 *      `basePath: false` opt-out. Set one and every path outside it stops
 *      being matched.
 *   2. Next's own compilation. `^literal$` is an approximation; the real
 *      pattern wraps it in an optional `_next/data` prefix group, an optional
 *      `.json|.rsc|.segments` suffix group, and an optional trailing
 *      `[/#?]` delimiter. Those are all optional, so the approximation errs
 *      only in the safe direction today — but "today" is a Next version, not
 *      a guarantee.
 *
 * So this runs against the COMPILED artefacts, after the build, and
 * brute-forces the short path space rather than asserting a curated list. A
 * curated list proves the paths someone thought of; the brute force is what
 * closes the class.
 *
 * WHY BOTH MANIFESTS. Next 16 writes a Node-runtime `proxy.ts` to
 * `functions-config-manifest.json` under `functions['/_middleware']`
 * (`next/dist/build/index.js`, where `functionsConfigManifest.functions` is
 * assigned), and an edge `middleware.ts` to `middleware-manifest.json`. A probe
 * reading one of them passes whenever the gate has moved to the other, so it
 * reads both: the edge manifest must hold no gate, and the Node manifest
 * exactly one. A proxy with no `config.matcher` compiles to `^.*$`, which gates
 * `/` and every exemption, so the `/`-must-be-public and exemption checks below
 * fail. The brute force, which looks for extra public paths, finds none.
 *
 * CI ordering matters and is why this is not a vitest test: .github/workflows
 * runs `pnpm test` BEFORE `pnpm build`, so at test time there is no manifest
 * to read. This runs as its own step after the build.
 *
 * Usage: node scripts/matcher-probe.mjs   (exit 0 pass, 1 fail)
 */

import { readFileSync } from "node:fs";
import path from "node:path";

const SERVER_DIR = path.resolve("./.next/server");
const EDGE_MANIFEST = path.join(SERVER_DIR, "middleware-manifest.json");
const NODE_MANIFEST = path.join(SERVER_DIR, "functions-config-manifest.json");
const GATE_KEY = "/_middleware";

/**
 * Deliberately hostile: path separators, the dot that anchors `favicon\.ico`,
 * percent and backslash for encoding tricks, the `[/#?]` delimiters the
 * compiled pattern treats as optional, and the two letters that start the
 * real exemptions (`n` for _next, `a` for api/auth).
 */
const ALPHABET = ["a", "n", "/", ".", "%", "\\", "#", "?", ":", "_"];
const MAX_SUFFIX = 4; // "/" plus 0..4 chars — 11 111 paths

/** Paths that MUST be public. Anything else public is a hole. */
const EXPECTED_PUBLIC = [
  "/",
  "/signin",
  "/signin/",
  "/api/auth",
  "/api/auth/session",
  "/api/auth/callback/resend",
  "/_next/static/chunks/main.js",
  "/_next/image",
  "/favicon.ico",
];

/**
 * Currently gated, and each is a deliberate decision rather than an accident.
 *
 * The bottom four are the live tripwire for advisor condition 8: `public/` is
 * empty today, so nothing is broken, but the first OG image, robots.txt or
 * AM-06 PWA manifest will 302 crawlers and strangers to /signin. When one of
 * those is added, the exemption list widens and this probe is what proves the
 * widening opened only what was intended.
 */
const MUST_STAY_GATED = [
  "/assets",
  "/assets/new",
  "/assets/cmxyz123",
  "/admin/users",
  "/admin/reference",
  "/me/assignments",
  "/people/cmxyz123",
  "/health",
  "/signin-foo",
  "/signinfoo",
  "/api/auth-foo",
  "/api/other",
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.json",
  "/og.png",
];

/** A missing or unparseable manifest is a failure, never an empty gate list. */
function readManifest(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(
      `Cannot read ${file}. Run \`pnpm build\` first.\n${error.message}`,
    );
  }
}

function loadMatcher() {
  const edge = readManifest(EDGE_MANIFEST);
  if (edge.middleware === null || typeof edge.middleware !== "object") {
    throw new Error(
      `${EDGE_MANIFEST} has no \`middleware\` object; Next changed its shape. ` +
        `Re-derive this probe against a real build before trusting it.`,
    );
  }
  const edgeGates = Object.keys(edge.middleware);
  if (edgeGates.length !== 0) {
    throw new Error(
      `Expected no edge middleware, found ${edgeGates.length} ` +
        `(${edgeGates.join(", ")}). The gate is src/proxy.ts on the Node ` +
        `runtime; a middleware.ts or an edge runtime moved it out of reach of ` +
        `this probe's Node manifest.`,
    );
  }

  const node = readManifest(NODE_MANIFEST);
  const functions = node.functions ?? {};
  if (!Object.hasOwn(functions, GATE_KEY)) {
    throw new Error(
      `Expected exactly one proxy entry, functions['${GATE_KEY}'], in ` +
        `${NODE_MANIFEST}; found none. Either src/proxy.ts is gone or Next ` +
        `changed where it records the proxy.`,
    );
  }

  const gate = functions[GATE_KEY];
  if (gate.runtime !== "nodejs") {
    throw new Error(
      `Expected the proxy on runtime "nodejs", found ${JSON.stringify(gate.runtime)}.`,
    );
  }

  const matchers = gate.matchers ?? [];
  if (matchers.length !== 1) {
    throw new Error(
      `Expected exactly one compiled matcher, found ${matchers.length}. ` +
        `src/proxy.ts declares one; more means something is generating them.`,
    );
  }

  return { regex: new RegExp(matchers[0].regexp), source: matchers[0].regexp };
}

function* candidates() {
  yield "/";
  let frontier = [""];
  for (let depth = 1; depth <= MAX_SUFFIX; depth += 1) {
    const next = [];
    for (const prefix of frontier) {
      for (const char of ALPHABET) {
        const suffix = prefix + char;
        next.push(suffix);
        yield `/${suffix}`;
      }
    }
    frontier = next;
  }
}

function main() {
  const { regex, source } = loadMatcher();
  const failures = [];

  // 1. Brute force: over the short path space, `/` must be the ONLY public path.
  const unexpectedlyPublic = [];
  let probed = 0;
  for (const candidate of candidates()) {
    probed += 1;
    if (!regex.test(candidate) && candidate !== "/") {
      unexpectedlyPublic.push(candidate);
    }
  }
  if (unexpectedlyPublic.length > 0) {
    failures.push(
      `${unexpectedlyPublic.length} path(s) bypass the gate besides "/": ` +
        `${unexpectedlyPublic
          .slice(0, 20)
          .map((p) => JSON.stringify(p))
          .join(", ")}`,
    );
  }

  // 2. `/` itself must be public — the whole point of the change.
  if (regex.test("/")) {
    failures.push(
      `"/" is gated. The landing page is public by design; the matcher's ` +
        `trailing quantifier must be ".+", not ".*".`,
    );
  }

  // 3. The known exemptions must stay exempt.
  for (const route of EXPECTED_PUBLIC) {
    if (regex.test(route)) {
      failures.push(`${route} should be public but is gated.`);
    }
  }

  // 4. Every real route must stay gated.
  for (const route of MUST_STAY_GATED) {
    if (!regex.test(route)) {
      failures.push(
        `${route} is PUBLIC. If that was intended, widen MUST_STAY_GATED ` +
          `deliberately — do not delete the entry to make this pass.`,
      );
    }
  }

  if (failures.length > 0) {
    console.error("matcher-probe: FAILED\n");
    console.error(`compiled matcher:\n  ${source}\n`);
    for (const failure of failures) console.error(`  ✗ ${failure}`);
    process.exit(1);
  }

  console.log(
    `matcher-probe: ok — one Node proxy, no edge middleware; ${probed} paths ` +
      `probed, "/" is the only public one; ${EXPECTED_PUBLIC.length} exemptions ` +
      `and ${MUST_STAY_GATED.length} gated routes verified.`,
  );
}

main();
