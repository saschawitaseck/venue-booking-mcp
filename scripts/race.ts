// Fire N create_date_hold calls for the same date at once, each from its own MCP
// client with its own idempotency_key, against a running server. Exactly one may
// win. Then the winner retries five times at once with its key, as after a lost
// reply: every retry must get its original hold_id back.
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
const keys = clients.map(() => crypto.randomUUID());
const hold = (c: Client, idempotency_key: string) =>
  c.callTool({ name: "create_date_hold", arguments: { offer_id: offer.offer_id, slot_id, idempotency_key } });
const results = await Promise.all(clients.map((c, i) => hold(c, keys[i])));
const won = results.filter((r) => !r.isError);
console.log(`${n} concurrent holds on ${offer.offer_id} ${slot_id}: ${won.length} granted, ${n - won.length} refused`);
let replayed = false;
const w = results.findIndex((r) => !r.isError);
if (w >= 0) {
  const winner = results[w].structuredContent as { hold_id: string };
  const retries = await Promise.all(Array.from({ length: 5 }, () => hold(clients[w], keys[w])));
  const ids = retries.map((r) => (r.isError ? "refused" : (r.structuredContent as { hold_id: string }).hold_id));
  replayed = ids.every((id) => id === winner.hold_id);
  console.log(
    `winner retried 5 times at once with its key: ${replayed ? `all got ${winner.hold_id}` : ids.join(", ")}`,
  );
  await first.callTool({ name: "cancel_date_hold", arguments: { hold_id: winner.hold_id } });
}
await Promise.all([first, ...clients].map((c) => c.close()));
process.exit(won.length === 1 && replayed ? 0 : 1);
