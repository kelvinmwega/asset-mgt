import { authConfig } from "@/auth.config";
import { env } from "@/lib/env";

/**
 * The proxy's Auth.js config factory (issue #14, ADR-003).
 *
 * Lives in its own module, separate from src/proxy.ts, for one reason:
 * proxy.ts imports `next-auth`, and next-auth's `lib/env.js` does a bare
 * `import "next/server"` that Node's ESM resolver rejects under vitest —
 * Next's bundler resolves it, vitest does not. So importing proxy.ts in a
 * test fails to collect at all, and the secret handling would have no runtime
 * seam to assert against. Here it has one, and src/proxy.test.ts calls this
 * function directly.
 *
 * MUST stay Prisma-free: the proxy runs on every matched request, so a
 * database client reachable from here is a per-request DB amplifier sitting in
 * front of the whole app. src/proxy.test.ts imports this module with Prisma,
 * src/lib/db.ts and src/auth.ts all made to throw on load.
 *
 * The secret comes through env(), the single chokepoint for required config.
 * The proxy runs on the Node runtime, so the edge carve-out that once made
 * this a literal `process.env` read no longer has a reason to exist. env()
 * throws naming every missing variable, and there is no fallback: a default
 * secret would sign sessions with a known value, and a missing one would
 * otherwise degrade the gate to anonymous, bouncing every signed-in user to
 * /signin — indistinguishable from broken sign-in.
 *
 * A factory rather than an object, for three reasons. The object form of
 * NextAuth() runs `setEnvDefaults` at module scope and caches the result,
 * `undefined` included, for the process's life. The spread stops that same
 * call writing a secret onto the shared `authConfig`, which src/auth.ts also
 * imports. And the read sits inside a function, so `next build` succeeds with
 * no environment populated (CI proves this every run).
 *
 * What the throw costs: next-auth awaits this factory once per request and
 * does not catch it (`initAuth` in `next-auth/lib/index.js`), so with any of
 * env()'s variables absent EVERY GATED ROUTE RETURNS 500 until it is restored.
 * A loud, obviously broken deployment beats a quietly anonymous one. The
 * message goes to the runtime log; the response is Next's generic 500. /signin
 * is outside the matcher, so this throw never reaches it, but the page reads
 * env() itself through src/auth.ts and 500s on the same missing variable —
 * measured on a secretless `next start`, where only `/` still renders. The
 * sign-in flow gains no distinguishable state either way: a generic 500 is not
 * a sign-in outcome.
 */
export function proxyAuthConfig() {
  return { ...authConfig, secret: env().AUTH_SECRET };
}
