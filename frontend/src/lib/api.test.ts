// Run: node --experimental-transform-types src/lib/api.test.ts
import assert from "node:assert/strict";
import { api, ApiError, NETWORK_ERROR } from "./api.ts";

type Call = { url: string; method: string };
function mockFetch(script: Array<"drop" | number>) {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? "GET" });
    const step = script.shift();
    if (step === "drop" || step === undefined) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify({ ok: true, detail: "nope" }), { status: step });
  }) as typeof fetch;
  return calls;
}

// Login survives one dropped connection (the live incident): retried once, then succeeds.
let calls = mockFetch(["drop", 200]);
assert.deepEqual(await api("/api/auth/login", { method: "POST", body: "{}" }), { ok: true, detail: "nope" });
assert.equal(calls.length, 2);

// GETs are retried too.
calls = mockFetch(["drop", 200]);
await api("/api/health");
assert.equal(calls.length, 2);

// Two drops: a clear, user-facing error after exactly two attempts.
calls = mockFetch(["drop", "drop"]);
await assert.rejects(api("/api/auth/login", { method: "POST", body: "{}" }), (e: ApiError) => e.status === 0 && e.message === NETWORK_ERROR);
assert.equal(calls.length, 2);

// Non-idempotent writes are never sent twice (a dropped signup or upload might have succeeded).
calls = mockFetch(["drop", 200]);
await assert.rejects(api("/api/auth/signup", { method: "POST", body: "{}" }));
assert.equal(calls.length, 1);
calls = mockFetch(["drop", 200]);
await assert.rejects(api("/api/incidents/1", { method: "PATCH", body: "{}" }));
assert.equal(calls.length, 1);

// HTTP errors are answers, not network failures: no retry.
calls = mockFetch([401, 200]);
await assert.rejects(api("/api/auth/login", { method: "POST", body: "{}" }), (e: ApiError) => e.status === 401);
assert.equal(calls.length, 1);

console.log("api.ts: all assertions passed");
