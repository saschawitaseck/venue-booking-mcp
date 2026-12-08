import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { buildServer } from "../src/server";
import { Calendar, emptyState } from "../src/store";

/** A calendar with a movable clock and predictable ids. */
export function calendarAt(iso: string) {
  const clock = { now: Date.parse(iso) };
  let n = 0;
  const cal = new Calendar(
    emptyState(),
    () => clock.now,
    (p) => `${p}_${++n}`,
  );
  return { cal, clock, advance: (ms: number) => (clock.now += ms) };
}

/**
 * An MCP client talking to the real handler in-process, over Streamable HTTP.
 * `versions` collects the MCP-Protocol-Version header of every request sent.
 */
export async function clientFor(cal: Calendar, negotiation: "legacy" | "auto" = "legacy", versions?: Set<string>) {
  const handler = createMcpHandler(() => buildServer(cal));
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
    fetch: (url, init) => {
      const request = new Request(url, init);
      const v = request.headers.get("mcp-protocol-version");
      if (v) versions?.add(v);
      return handler.fetch(request);
    },
  });
  const client = new Client({ name: "test", version: "0" }, { versionNegotiation: { mode: negotiation } });
  await client.connect(transport);
  return client;
}

// biome-ignore lint/suspicious/noExplicitAny: test helper over untyped tool output
export type Json = any;

export async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join(" ");
  return { isError: r.isError === true, text, data: r.structuredContent as Json };
}
