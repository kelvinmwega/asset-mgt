#!/usr/bin/env node
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import { encode } from "next-auth/jwt";

const NEXT_BIN = createRequire(import.meta.url).resolve("next/dist/bin/next");
const HOST = "localhost";
const LOOPBACKS = ["127.0.0.1", "::1"];
const NO_SUCH_ADDRESS = ["EADDRNOTAVAIL", "EAFNOSUPPORT"];
const DEFAULT_PORT = 8700;
const SESSION_COOKIE = "authjs.session-token";
const PUBLIC_PAGES = ["/", "/signin"];
const GATED = ["/assets", "/admin/users", "/me/assignments", "/health"];
const READY_TIMEOUT_MS = 60_000;
const REQUEST_TIMEOUT_MS = 20_000;
const STOP_TIMEOUT_MS = 10_000;
const LOG_TAIL_LINES = 60;

/** `--port <n>`, refused unless it is a whole number a server can bind. */
function readPort(argv) {
  const at = argv.indexOf("--port");
  if (at === -1) return DEFAULT_PORT;
  const port = Number(argv[at + 1]);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`--port needs a port number, read ${argv[at + 1]}`);
  }
  return port;
}

function token() {
  return randomBytes(32).toString("base64url");
}

/**
 * The app configuration the server boots with, generated here for each run.
 *
 * Generated rather than set by the CI step, for three reasons. A value fixed
 * across runs is one a constant secret in the factory could match, which is the
 * mutation the JWT pair exists to catch, and a workflow expression cannot make
 * a random one. A value the step's `env:` holds is printed in the job log. And
 * a local run outside the sandbox would otherwise take any variable its caller
 * forgot from the repository's `.env`, which holds production values; Next's
 * env loader never overrides a key the process already defines, so defining
 * every key the app requires keeps all of them out.
 *
 * `DATABASE_URL` points at TEST-NET-1 (RFC 5737), which routes nowhere, so a
 * gate that opens a database connection fails its requests instead of passing
 * against the CI job's Postgres service.
 */
function smokeEnv() {
  return {
    AUTH_SECRET: token(),
    AUTH_RESEND_KEY: `re_${token()}`,
    AUTH_EMAIL_FROM: `gate-smoke-${randomBytes(8).toString("hex")}@example.invalid`,
    DATABASE_URL: `postgresql://gate-smoke:${token()}@192.0.2.1:5432/gate_smoke?connect_timeout=3`,
    AUTH_TRUST_HOST: "true",
  };
}

/**
 * Refuses a port something already holds on either loopback address. Whatever
 * holds it could answer this run's requests, since `localhost` resolves to
 * both: an earlier build's server, still running, would pass or fail this
 * build's gate on that build's code. A host with no IPv6 loopback reports
 * EADDRNOTAVAIL or EAFNOSUPPORT for `::1`, which nothing can then hold.
 */
function assertPortFree(port) {
  return Promise.all(
    LOOPBACKS.map(
      (address) =>
        new Promise((resolve, reject) => {
          const probe = net.createServer();
          probe.once("error", (error) => {
            if (NO_SUCH_ADDRESS.includes(error.code)) {
              resolve();
              return;
            }
            reject(
              new Error(
                `port ${port} on ${address} is not free (${error.code}); stop what holds it, or pass --port`,
              ),
            );
          });
          probe.listen(port, address, () => probe.close(resolve));
        }),
    ),
  );
}

/**
 * Starts `next start` on the build in the working directory and resolves once
 * it answers any request. A server that exits first is a failure, never a
 * reason to keep polling something else on the port.
 *
 * It is bound and addressed as `localhost`, never by a loopback IP: Next
 * rewrites a loopback IP in the request URL to `localhost`, so a request to
 * 127.0.0.1 gets a `callbackUrl` naming another host than the one requested.
 */
async function boot(port, env, secrets) {
  await assertPortFree(port);
  const log = [];
  const child = spawn(
    process.execPath,
    [NEXT_BIN, "start", "-p", String(port), "-H", HOST],
    {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const record = (chunk) => {
    let text = chunk.toString();
    for (const secret of secrets) text = text.split(secret).join("<redacted>");
    log.push(...text.split("\n"));
    log.splice(0, Math.max(0, log.length - LOG_TAIL_LINES));
  };
  child.stdout.on("data", record);
  child.stderr.on("data", record);
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const server = { child, exited, log, origin: `http://${HOST}:${port}` };

  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `next start exited (${child.exitCode ?? child.signalCode}) before answering\n${log.join("\n")}`,
      );
    }
    try {
      await fetch(server.origin, {
        redirect: "manual",
        signal: AbortSignal.timeout(2_000),
      });
      return server;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  await stop(server);
  throw new Error(
    `next start did not answer within ${READY_TIMEOUT_MS} ms\n${log.join("\n")}`,
  );
}

async function stop(server) {
  if (server.child.exitCode !== null || server.child.signalCode !== null) {
    return;
  }
  server.child.kill("SIGTERM");
  const timer = setTimeout(() => server.child.kill("SIGKILL"), STOP_TIMEOUT_MS);
  await server.exited;
  clearTimeout(timer);
}

async function get(server, pathname, session) {
  const response = await fetch(new URL(pathname, server.origin), {
    redirect: "manual",
    headers: session ? { cookie: `${SESSION_COOKIE}=${session}` } : {},
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  await response.arrayBuffer();
  return {
    status: response.status,
    location: response.headers.get("location"),
  };
}

/**
 * The proxy's own refusal: 307 to /signin with `callbackUrl` equal to the
 * requested URL. A bare 307 to /signin is not enough, because with no proxy at
 * all the (app) layout's `requireRole` still answers one, without
 * `callbackUrl`, for every page under it.
 */
function proxyRedirectProblem(server, pathname, { status, location }) {
  const requested = new URL(pathname, server.origin).href;
  if (status !== 307 || location === null) {
    return `expected 307 to /signin, got ${status}${location ? ` to ${location}` : ""}`;
  }
  const target = new URL(location, server.origin);
  if (target.pathname !== "/signin") {
    return `expected Location path /signin, got ${target.pathname}`;
  }
  const callbackUrl = target.searchParams.get("callbackUrl");
  if (callbackUrl !== requested) {
    return `expected callbackUrl ${requested}, got ${callbackUrl ?? "none"}: only the proxy sets it`;
  }
  return null;
}

/**
 * Boots the built app twice and drives the auth gate over HTTP (advisor
 * condition C4, 2026-11-28; TECH-SPEC next16-dependency-refresh I2).
 *
 * src/proxy.test.ts calls the gate's config factory and scripts/matcher-probe.mjs
 * reads the compiled matcher. Neither sends a request, so neither sees what one
 * gets back, which is where a secret that never reaches the gate shows
 * (issue #14).
 *
 * The secretless boot sets AUTH_SECRET to the empty string rather than leaving
 * it out, because Next's env loader fills only keys the process does not
 * define: left out, a `.env` beside the build would supply the production
 * secret. env() refuses the empty string as it refuses a missing one, so the
 * gate must answer 5xx. Any other answer means the gate did not take its secret
 * from env(): a fallback secret, or a direct `process.env` read, which Auth.js
 * turns into a gate that sends everyone to /signin.
 *
 * Usage: node scripts/gate-smoke.mjs [--port <n>], after `pnpm build`
 * (exit 0 pass, 1 fail).
 */
async function main() {
  const port = readPort(process.argv.slice(2));
  if (!existsSync(".next/BUILD_ID")) {
    throw new Error("no build in .next. Run `pnpm build` first.");
  }
  const env = smokeEnv();
  const otherSecret = token();
  const secrets = [...Object.values(env), otherSecret];
  const sessionFor = (secret) =>
    encode({ token: { sub: "gate-smoke" }, secret, salt: SESSION_COOKIE });
  const results = [];
  const check = (label, problem) => results.push({ label, problem });
  const logs = [];

  let server = await boot(port, env, secrets);
  logs.push(["with the run's secret", server.log]);
  try {
    for (const pathname of PUBLIC_PAGES) {
      const { status } = await get(server, pathname);
      check(
        `GET ${pathname} (public)`,
        status === 200 ? null : `expected 200, got ${status}`,
      );
    }
    for (const pathname of GATED) {
      check(
        `GET ${pathname} (no session)`,
        proxyRedirectProblem(server, pathname, await get(server, pathname)),
      );
    }
    const signed = await get(
      server,
      "/health",
      await sessionFor(env.AUTH_SECRET),
    );
    check(
      "GET /health (session signed with the run's secret)",
      signed.status === 200 ? null : `expected 200, got ${signed.status}`,
    );
    check(
      "GET /health (session signed with another secret)",
      proxyRedirectProblem(
        server,
        "/health",
        await get(server, "/health", await sessionFor(otherSecret)),
      ),
    );
  } finally {
    await stop(server);
  }

  server = await boot(port, { ...env, AUTH_SECRET: "" }, secrets);
  logs.push(["with no AUTH_SECRET", server.log]);
  try {
    const { status } = await get(server, "/health");
    check(
      "GET /health (no AUTH_SECRET, no session)",
      status >= 500 && status < 600
        ? null
        : `expected 5xx, got ${status}: the gate did not take its secret from env()`,
    );
  } finally {
    await stop(server);
  }

  for (const { label, problem } of results) {
    console.log(problem ? `  ✗ ${label}: ${problem}` : `  ✓ ${label}`);
  }
  const failed = results.filter(({ problem }) => problem);
  if (failed.length > 0) {
    for (const [name, log] of logs) {
      console.error(`\nnext start ${name}, last lines:\n${log.join("\n")}`);
    }
    console.error(
      `gate-smoke: FAILED — ${failed.length} of ${results.length} checks`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(
    `gate-smoke: ok — ${results.length} checks over two boots of next start`,
  );
}

main().catch((error) => {
  console.error(`gate-smoke: FAILED — ${error.message}`);
  process.exitCode = 1;
});
