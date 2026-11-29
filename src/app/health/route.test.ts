// @vitest-environment node
import { describe, expect, it } from "vitest";

import { GET } from "./route";

describe("GET /health", () => {
  it("reports the Node runtime, which the post-promote check reads (C9)", async () => {
    const body = await GET().json();
    expect(body.runtime).toBe(process.version);
  });
});
