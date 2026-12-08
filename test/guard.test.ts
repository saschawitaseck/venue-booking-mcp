import { describe, expect, it } from "vitest";
import { guard } from "../src/guard";

const req = (url: string, headers: Record<string, string> = {}) =>
  new Request(url, { method: "POST", headers: { Host: new URL(url).host, ...headers } });

describe("Origin and Host checks", () => {
  it("on localhost, refuses a foreign Origin and a rebound Host", () => {
    expect(guard(req("http://127.0.0.1:8787/mcp"))).toBeUndefined();
    expect(guard(req("http://localhost:8787/mcp", { Origin: "http://localhost:6274" }))).toBeUndefined();
    expect(guard(req("http://127.0.0.1:8787/mcp", { Origin: "https://attacker.example" }))?.status).toBe(403);
    expect(guard(req("http://localhost:8787/mcp", { Host: "attacker.example:8787" }))?.status).toBe(403);
  });

  it("on a public host, accepts any well-formed web Origin and refuses opaque or malformed ones", () => {
    const url = "https://venue-booking-mcp.demo.workers.dev/mcp";
    expect(guard(req(url))).toBeUndefined();
    expect(guard(req(url, { Origin: "https://inspector.example" }))).toBeUndefined();
    expect(guard(req(url, { Origin: "null" }))?.status).toBe(403);
    expect(guard(req(url, { Origin: "file://" }))?.status).toBe(403);
    expect(guard(req(url, { Origin: "https://a.example/path" }))?.status).toBe(403);
  });
});
