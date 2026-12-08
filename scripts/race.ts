// Fire N create_date_hold calls for the same date at once, each from its own MCP
// client, against a running server. Exactly one may win.
// npx tsx scripts/race.ts http://127.0.0.1:8787/mcp 50
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const url = new URL(process.argv[2] ?? "http://127.0.0.1:8787/mcp");
const n = Number(process.argv[3] ?? 50);

async function client() {
  const c = new Client({ name: "race", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(url));
  return c;
}

const first = await client();
const open = await first.callTool({ name: "search_open_dates", arguments: { venue_id: "tram-shed-melbourne" } });
const offer = (open.structuredContent as { offers: { offer_id: string; slots: { slot_id: string }[] }[] }).offers[0];
const slot_id = offer.slots[0].slot_id;
const clients = await Promise.all(Array.from({ length: n }, client));
const results = await Promise.all(
  clients.map((c) => c.callTool({ name: "create_date_hold", arguments: { offer_id: offer.offer_id, slot_id } })),
);
const won = results.filter((r) => !r.isError);
const winner = won[0]?.structuredContent as { hold_id: string } | undefined;
if (winner) await first.callTool({ name: "cancel_date_hold", arguments: { hold_id: winner.hold_id } });
console.log(`${n} concurrent holds on ${offer.offer_id} ${slot_id}: ${won.length} granted, ${n - won.length} refused`);
await Promise.all([first, ...clients].map((c) => c.close()));
process.exit(won.length === 1 ? 0 : 1);
