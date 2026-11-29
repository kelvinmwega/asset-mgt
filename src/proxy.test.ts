// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { authConfig as AuthConfig } from "@/auth.config";
import type { proxyAuthConfig as ProxyAuthConfig } from "@/auth.proxy";

// why: C2 (TECH-SPEC § 5) — the gate's import graph must never load Prisma, the DB client or the Node-side auth config
vi.mock("@prisma/client", () => {
  throw new Error("@prisma/client reached the proxy's import graph");
});
vi.mock("@/lib/db", () => {
  throw new Error("src/lib/db.ts reached the proxy's import graph");
});
vi.mock("@/auth", () => {
  throw new Error("src/auth.ts reached the proxy's import graph");
});

const OTHER_VARS = {
  DATABASE_URL: "postgresql://proxy-test.invalid:5432/none",
  AUTH_RESEND_KEY: "re_proxy_test",
  AUTH_EMAIL_FROM: "proxy-test@example.invalid",
};

let proxyAuthConfig: typeof ProxyAuthConfig;
let authConfig: typeof AuthConfig;

/**
 * Fresh modules and a known environment before every case, because env()
 * caches its first parse for the life of the module: without
 * `vi.resetModules()` the first case to call it would pin AUTH_SECRET's
 * presence or absence for every case after it. The other variables env()
 * demands (OTHER_VARS) are populated so that each case turns on AUTH_SECRET
 * alone, and `vi.unstubAllEnvs()` restores a variable that started absent by
 * deleting it (testing/restore-env-by-delete).
 */
beforeEach(async () => {
  for (const [name, value] of Object.entries(OTHER_VARS)) {
    vi.stubEnv(name, value);
  }
  vi.resetModules();
  ({ proxyAuthConfig } = await import("@/auth.proxy"));
  ({ authConfig } = await import("@/auth.config"));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * Guards on the proxy's secret handling (issue #14), through the REAL env().
 *
 * The factory lives in src/auth.proxy.ts and is exported so these can assert
 * BEHAVIOUR. An earlier revision asserted the source text instead, and the
 * advisor was right to reject it: a grep closes the spelling it was shown, not
 * the class. `?? "dev-secret"` was red-proved and guarded, and
 *
 *     const effective = secret || "dev-secret";
 *
 * would have walked straight past the same guard — throw unreachable, the
 * gate silently signing sessions with a known value. Calling the factory
 * closes the class: whatever route the code takes, either it throws or it
 * returns the real secret. env() is not mocked, so a `.default(…)` added to
 * its schema is caught here too.
 *
 * What these still cannot prove: that the deployed proxy function receives
 * AUTH_SECRET at all. The symptom of that failure — every authenticated user
 * bounced to /signin — is indistinguishable from broken sign-in, which is why
 * #14 was worth pre-empting. Only a post-promote check on production shows the
 * happy path.
 */
describe("proxyAuthConfig", () => {
  it("throws, naming the variable, when AUTH_SECRET is absent", () => {
    vi.stubEnv("AUTH_SECRET", undefined);
    expect(() => proxyAuthConfig()).toThrow(
      /environment variables: AUTH_SECRET$/,
    );
  });

  it("passes the secret through when it is present", () => {
    vi.stubEnv("AUTH_SECRET", "test-secret-value");
    expect(proxyAuthConfig().secret).toBe("test-secret-value");
  });

  /**
   * The class-closing assertion. Any fallback — ??, ||, an intermediate
   * variable, a second return branch, a schema default — makes this produce a
   * truthy secret without throwing, and fails here regardless of how it is
   * spelled.
   */
  it("never yields a truthy secret when the variable is absent", () => {
    vi.stubEnv("AUTH_SECRET", undefined);

    let yielded: unknown;
    try {
      yielded = proxyAuthConfig().secret;
    } catch {
      yielded = undefined;
    }
    expect(yielded).toBeFalsy();
  });

  /**
   * authConfig is imported by src/auth.ts too. The spread in the factory is
   * what stops next-auth's setEnvDefaults writing a secret onto it.
   */
  it("does not mutate the shared authConfig", () => {
    vi.stubEnv("AUTH_SECRET", "test-secret-value");
    proxyAuthConfig();
    expect(authConfig).not.toHaveProperty("secret");
  });
});

/**
 * The gate's import graph stays Prisma-free (C2). This file mocks
 * `@prisma/client`, src/lib/db.ts and src/auth.ts to throw on load, so any
 * import reaching one of them from src/auth.proxy.ts or src/auth.config.ts
 * rejects here, whatever path it takes to get there.
 */
describe("proxy import graph", () => {
  it("loads src/auth.proxy.ts without Prisma, the DB client or src/auth.ts", async () => {
    vi.resetModules();
    await expect(import("@/auth.proxy")).resolves.toHaveProperty(
      "proxyAuthConfig",
      expect.any(Function),
    );
  });
});

/**
 * src/proxy.ts imports next-auth, which cannot be imported under vitest (see
 * src/auth.proxy.ts), so the facts below have no runtime seam and are read
 * from the source. Comments are stripped first, and finding that out cost a
 * red test: the docblocks explain why the eager `NextAuth(authConfig)` form was
 * replaced, and the negative assertion matched the explanation.
 */
describe("proxy source shape", () => {
  const codeOf = (file: string) =>
    readFileSync(path.resolve(import.meta.dirname, file), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");

  /**
   * `NextAuth(proxyAuthConfig())` would typecheck and pass every behavioural
   * test in this file while moving the read back to module scope — the exact
   * bug #14 is about. Only the source shows the difference.
   */
  it("passes the factory to NextAuth without calling it", () => {
    const source = codeOf("proxy.ts");
    expect(source).toMatch(
      /export const proxy = NextAuth\(\s*proxyAuthConfig\s*\)\.auth/,
    );
    expect(source).not.toMatch(/NextAuth\(\s*proxyAuthConfig\(\)\s*\)/);
    expect(source).not.toMatch(/NextAuth\(\s*authConfig\s*\)/);
  });

  /**
   * The import-graph test above loads src/auth.proxy.ts, not src/proxy.ts, so
   * an import added to the proxy itself would pass it. This pins the proxy's
   * own imports to the list asserted below, counting side-effect imports,
   * dynamic `import()` and `export … from` re-exports wherever they sit on a
   * line.
   */
  it("imports exactly next-auth and @/auth.proxy", () => {
    const specifiers = [
      ...codeOf("proxy.ts").matchAll(
        /\b(?:import|export)\s*(?:[\w*{}\s,$]*?\s*from\s*)?\(?\s*["']([^"']+)["']/g,
      ),
    ].map((match) => match[1]);
    expect(specifiers).toEqual(["next-auth", "@/auth.proxy"]);
  });
});

/**
 * The public-route matcher (adopter-facing landing page, `/`).
 *
 * These execute the matcher rather than grepping it, for the reason the
 * docblock above gives: a source assertion closes the spelling it was shown,
 * not the class. Compiling the pattern and running paths through it means any
 * future rewrite — a different quantifier, an added alternation branch, a
 * reordered lookahead — is judged on what it actually gates.
 *
 * Approximation, stated: Next compiles matcher strings with path-to-regexp.
 * This pattern is raw regex apart from the leading slash, so `^…$` is faithful
 * for the quantifier semantics under test. What this does NOT prove is that
 * the built proxy applies the matcher identically — scripts/matcher-probe.mjs
 * checks the compiled manifest for that, after the build.
 */
describe("public matcher", () => {
  /**
   * The matcher is read out of the source rather than imported, because
   * importing src/proxy.ts pulls next-auth into the test environment and the
   * suite dies on a module resolution error before a single assertion runs.
   * The extraction itself is asserted, so a refactor that moves or multiplies
   * the matcher fails loudly instead of quietly testing nothing.
   */
  const matcherRegex = () => {
    const source = readFileSync(
      path.resolve(import.meta.dirname, "proxy.ts"),
      "utf8",
    )
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");

    const block = source.match(/matcher:\s*\[([\s\S]*?)\]/);
    expect(block, "proxy.ts no longer declares matcher: [...]").not.toBeNull();

    const literals = [...block![1].matchAll(/"(?:[^"\\]|\\.)*"/g)].map(
      (match) => JSON.parse(match[0]) as string,
    );
    expect(literals).toHaveLength(1);

    return new RegExp(`^${literals[0]}$`);
  };

  /**
   * Gated means "the proxy runs on it". The proxy only authenticates;
   * requireRole in each page and action is what authorises. A route dropping
   * off this list is a route that lost its session gate. `/a` is the
   * single-character boundary the `.+` quantifier turns on, and the
   * `-foo`/`foo` siblings hold the anchoring the advisor conditioned on.
   */
  const GATED = [
    "/assets",
    "/assets/new",
    "/assets/cmxyz123",
    "/admin/users",
    "/admin/reference",
    "/me/assignments",
    "/people/cmxyz123",
    "/health",
    "/a",
    "/signin-foo",
    "/signinfoo",
    "/api/auth-foo",
    "/api/other",
  ];

  const PUBLIC = [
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
   * Red-proved: reverting the quantifier to `.*` matches "" here and this
   * fails, which is the whole landing-page change in one assertion.
   */
  it("leaves the root public", () => {
    expect(matcherRegex().test("/")).toBe(false);
  });

  it.each(GATED)("gates %s", (route) => {
    expect(matcherRegex().test(route)).toBe(true);
  });

  it.each(PUBLIC)("exempts %s", (route) => {
    expect(matcherRegex().test(route)).toBe(false);
  });

  /**
   * The class-closing assertion. Opening the root by widening the
   * alternation — the tempting fix — tends to open a subtree with it; any
   * such change makes some GATED entry fall through and fails here as well
   * as above. Kept separate so the failure message names the count.
   */
  it("opens exactly one path and no more", () => {
    const regex = matcherRegex();
    const opened = [...GATED, "/"].filter((route) => !regex.test(route));
    expect(opened).toEqual(["/"]);
  });
});
