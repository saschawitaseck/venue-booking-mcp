import { describe, expect, it } from "vitest";
import fixtures from "../fixtures/venues.json";
import pkg from "../package.json";
import { calendarAt, call, clientFor } from "./helpers";

const NOW = "2026-12-08T10:00:00+01:00";
const READS = [
  "list_venues",
  "search_open_dates",
  "get_quote_range",
  "list_tours",
  "get_booking_request",
  "show_venues",
];
const WRITES = ["create_date_hold", "cancel_date_hold", "request_booking", "request_reschedule", "request_tour"];

describe("tool surface", () => {
  it("lists six read tools and five write tools, each titled and annotated", async () => {
    const client = await clientFor(calendarAt(NOW).cal);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...READS, ...WRITES].sort());
    for (const t of tools) {
      expect(t.title, t.name).toBeTruthy();
      expect(t.description?.length, t.name).toBeLessThanOrEqual(280);
      expect(t.annotations?.readOnlyHint, t.name).toEqual(expect.any(Boolean));
      expect(t.annotations?.destructiveHint, t.name).toEqual(expect.any(Boolean));
      expect(t.annotations?.openWorldHint, t.name).toEqual(expect.any(Boolean));
      const a = t.annotations ?? {};
      if (READS.includes(t.name)) {
        expect(a, t.name).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });
      } else {
        expect(a, t.name).toMatchObject({ readOnlyHint: false, destructiveHint: true });
      }
      expect(a.openWorldHint, t.name).toBe(false);
    }
  });

  it("serves a 2026-07-28 client and a 2025-era client the same tools", async () => {
    for (const [mode, era] of [
      ["auto", /^2026-/],
      ["legacy", /^2025-/],
    ] as const) {
      const seen = new Set<string>();
      const client = await clientFor(calendarAt(NOW).cal, mode, seen);
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(11);
      expect([...seen].length, mode).toBeGreaterThan(0);
      for (const v of seen) expect(v, mode).toMatch(era);
    }
  });

  it("reports the package version as its serverInfo version", async () => {
    const client = await clientFor(calendarAt(NOW).cal);
    expect(client.getServerVersion()?.version).toBe(pkg.version);
  });

  it("lists only the four fixture cities", async () => {
    const client = await clientFor(calendarAt(NOW).cal);
    const listed = (await call(client, "list_venues")).data.venues.map((v: { city: string }) => v.city);
    expect(listed).toEqual(fixtures.venues.map((v) => v.city));
  });

  it("serves the venue card resource for hosts that render MCP Apps", async () => {
    const client = await clientFor(calendarAt(NOW).cal);
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toContain("ui://carver/venues.html");
    const read = await client.readResource({ uri: "ui://carver/venues.html" });
    expect(read.contents[0]?.mimeType).toBe("text/html;profile=mcp-app");
    const shown = await call(client, "show_venues", {});
    expect(shown.isError).toBe(false);
    expect(shown.data.venues).toHaveLength(4);
    const { tools } = await client.listTools();
    const render = tools.find((t) => t.name === "show_venues");
    expect(render?._meta).toMatchObject({ ui: { resourceUri: "ui://carver/venues.html" } });
  });

  it("returns a pending booking request by id", async () => {
    const { cal } = calendarAt(NOW);
    const client = await clientFor(cal);
    const slot = (await call(client, "search_open_dates", { venue_id: "lantern-hall-austin", limit: 1 })).data.offers[0]
      .slots[0];
    const hold = await call(client, "create_date_hold", { offer_id: "lantern-hall-evening", slot_id: slot.slot_id });
    const rec = (await call(client, "request_booking", { hold_id: hold.data.hold_id })).data;
    const again = await call(client, "get_booking_request", { booking_id: rec.booking_id });
    expect(again.isError).toBe(false);
    expect(again.data.booking_id).toBe(rec.booking_id);
    expect(again.data.status).toBe("pending_owner_approval");
  });

  it("takes no personal data in any tool input", async () => {
    const client = await clientFor(calendarAt(NOW).cal);
    const { tools } = await client.listTools();
    const keys = tools.flatMap((t) => Object.keys((t.inputSchema as { properties?: object }).properties ?? {}));
    for (const k of keys) expect(k).not.toMatch(/name|email|phone|address|card|contact/i);
  });
});

describe("lifecycle over MCP", () => {
  it("holds, refuses a second hold, requests, reschedules and restates F", async () => {
    const { cal } = calendarAt(NOW);
    const client = await clientFor(cal);
    const open = (await call(client, "search_open_dates", { venue_id: "ancienne-imprimerie-lyon" })).data;
    const [first, second] = open.offers[0].slots;
    const offer_id = "ancienne-imprimerie-evening";

    const hold = await call(client, "create_date_hold", { offer_id, slot_id: first.slot_id });
    expect(hold.isError).toBe(false);
    expect(hold.data.expires_at).toBe("2026-12-08T10:15:00+01:00");

    const again = await call(client, "create_date_hold", { offer_id, slot_id: first.slot_id });
    expect(again.isError).toBe(true);
    expect(again.text).toContain("is not open");

    const rec = (await call(client, "request_booking", { hold_id: hold.data.hold_id })).data;
    expect(rec.status).toBe("pending_owner_approval");
    expect(rec.payment.schedules.reduce((s: number, x: { amount: number }) => s + x.amount, 0)).toBe(rec.price.amount);
    // F = window close (19:00 + 6h) + contest window (1 day); no withdrawal right at a date-specific venue
    expect(rec.final_not_before).toBe(`${addDays(first.slot_id, 2)}T01:00:00+01:00`);

    const moved = (await call(client, "request_reschedule", { booking_id: rec.booking_id, slot_id: second.slot_id }))
      .data;
    expect(moved.booking_id).toBe(rec.booking_id);
    expect(moved.version).toBe(2);
    expect(moved.restated_at).toBe("2026-12-08T10:00:00+01:00");
    expect(moved.final_not_before).not.toBe(rec.final_not_before);

    // the old date is open again, the new one is not
    const after = (await call(client, "search_open_dates", { venue_id: "ancienne-imprimerie-lyon", limit: 50 })).data;
    const ids = after.offers[0].slots.map((s: { slot_id: string }) => s.slot_id);
    expect(ids).toContain(first.slot_id);
    expect(ids).not.toContain(second.slot_id);
  });

  it("never confirms: every write answers pending, held or cancelled", async () => {
    const { cal } = calendarAt(NOW);
    const client = await clientFor(cal);
    const tours = (await call(client, "list_tours", { venue_id: "kawabata-room-osaka" })).data;
    const tour = await call(client, "request_tour", {
      venue_id: "kawabata-room-osaka",
      tour_slot_id: tours.tour_slots[0].tour_slot_id,
    });
    expect(tour.data.status).toBe("pending_owner_approval");
    const slot = (await call(client, "search_open_dates", { venue_id: "kawabata-room-osaka" })).data.offers[0].slots[0];
    const hold = await call(client, "create_date_hold", { offer_id: "kawabata-room-day", slot_id: slot.slot_id });
    expect(hold.data.status).toBe("held");
    const c1 = await call(client, "cancel_date_hold", { hold_id: hold.data.hold_id });
    const c2 = await call(client, "cancel_date_hold", { hold_id: hold.data.hold_id });
    expect(c1.data).toEqual(c2.data); // idempotent
    expect(c1.data.status).toBe("cancelled");
  });

  it("returns errors that say what to fix", async () => {
    const client = await clientFor(calendarAt(NOW).cal);
    const none = await call(client, "get_quote_range", {});
    expect(none.text).toContain("give a venue_id or an offer_id");
    const bad = await call(client, "get_quote_range", { venue_id: "nope" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("unknown venue_id nope");
    const badDate = await call(client, "search_open_dates", { from: "8.12.2026" });
    expect(badDate.isError).toBe(true);
    expect(badDate.text).toContain("YYYY-MM-DD");
    for (const from of ["2027-02-30", "2027-13-01"]) {
      const impossible = await call(client, "search_open_dates", { from });
      expect(impossible.isError).toBe(true);
      expect(impossible.text).toContain(`must be a real date as YYYY-MM-DD, got ${from}`);
    }
    const closedDay = await call(client, "create_date_hold", {
      offer_id: "lantern-hall-evening",
      slot_id: "2027-01-12",
    });
    expect(closedDay.text).toContain("not open");
  });

  it("answers not found for an id named like an Object.prototype member", async () => {
    const { cal } = calendarAt(NOW);
    const client = await clientFor(cal);
    for (const id of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"]) {
      for (const tool of ["cancel_date_hold", "request_booking"]) {
        const r = await call(client, tool, { hold_id: id });
        expect(r.isError, `${tool} ${id}`).toBe(true);
        expect(r.text, `${tool} ${id}`).toBe(`unknown, expired or already used hold ${id}`);
      }
      const r = await call(client, "request_reschedule", { booking_id: id, slot_id: "2027-01-15" });
      expect(r.isError, id).toBe(true);
      expect(r.text, id).toBe(`unknown or lapsed booking request ${id}`);
    }
    expect(cal.state).toEqual({ holds: {}, requests: {}, tours: {}, cancelled: {}, keys: {} });
  });
});

describe("retrying a hold over MCP", () => {
  // The reply to the first create_date_hold is lost; the caller can't tell whether the hold exists.
  const offer_id = "tram-shed-evening";
  const slot_id = "2027-01-15";
  const key = "hold-for-the-15th-from-my-client";

  it("retry by the same client returns the original hold", async () => {
    const { cal } = calendarAt(NOW);
    const client = await clientFor(cal);
    const first = await call(client, "create_date_hold", { offer_id, slot_id, idempotency_key: key });
    const retry = await call(client, "create_date_hold", { offer_id, slot_id, idempotency_key: key });
    expect(first.isError).toBe(false);
    expect(retry.isError).toBe(false);
    expect(retry.data).toEqual(first.data); // same hold_id, status "held", same expires_at
    expect(Object.keys(cal.state.holds)).toEqual([first.data.hold_id]); // the retry placed nothing new
    // Without a key, the same retry is refused as if a stranger held the date:
    const bare = await call(client, "create_date_hold", { offer_id, slot_id });
    expect(bare.text).toContain("is not open");
  });

  it("a different client is still refused", async () => {
    const { cal } = calendarAt(NOW);
    const mine = await clientFor(cal);
    const theirs = await clientFor(cal);
    await call(mine, "create_date_hold", { offer_id, slot_id, idempotency_key: key });
    for (const args of [{}, { idempotency_key: "hold-for-the-15th-from-their-client" }]) {
      const other = await call(theirs, "create_date_hold", { offer_id, slot_id, ...args });
      expect(other.isError).toBe(true);
      expect(other.text).toContain("is not open");
    }
  });

  it("refuses a key reused for another date, and never replays a hold that is gone", async () => {
    const { cal } = calendarAt(NOW);
    const client = await clientFor(cal);
    const hold = await call(client, "create_date_hold", { offer_id, slot_id, idempotency_key: key });
    const other = await call(client, "create_date_hold", { offer_id, slot_id: "2027-01-16", idempotency_key: key });
    expect(other.isError).toBe(true);
    expect(other.text).toContain("already holds 2027-01-15 on tram-shed-evening; use a new key");
    await call(client, "cancel_date_hold", { hold_id: hold.data.hold_id });
    const after = await call(client, "create_date_hold", { offer_id, slot_id, idempotency_key: key });
    expect(after.isError).toBe(true);
    expect(after.text).toContain(`(${hold.data.hold_id}) is cancelled; use a new key`);
  });

  it("refuses a late retry, after the hold lapsed, and places nothing", async () => {
    const { cal, advance } = calendarAt(NOW);
    const client = await clientFor(cal);
    const hold = await call(client, "create_date_hold", { offer_id, slot_id, idempotency_key: key });
    advance(15 * 60_000 + 1000); // one second past the hold's 15 minutes
    const late = await call(client, "create_date_hold", { offer_id, slot_id, idempotency_key: key });
    expect(late.isError).toBe(true);
    expect(late.text).toContain(`(${hold.data.hold_id}) has expired; use a new key to hold again`);
    expect(cal.state.holds).toEqual({}); // before this check, the retry placed a second hold
  });

  it("gives 1 hold to 50 clients asking at once with their own keys, and refuses 49", async () => {
    const { cal } = calendarAt(NOW);
    const clients = await Promise.all(Array.from({ length: 50 }, () => clientFor(cal)));
    const answers = await Promise.all(
      clients.map((c, i) =>
        call(c, "create_date_hold", {
          offer_id,
          slot_id,
          idempotency_key: `client-${String(i).padStart(2, "0")}-key-0001`,
        }),
      ),
    );
    expect(answers.filter((a) => !a.isError)).toHaveLength(1);
    expect(answers.filter((a) => a.isError && a.text.includes("is not open"))).toHaveLength(49);
  });
});

function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
