import { describe, expect, it } from "vitest";
import { calendarAt, call, clientFor } from "./helpers";

const NOW = "2026-12-08T10:00:00+01:00";
const READS = ["list_venues", "search_open_dates", "get_quote_range", "list_tours"];
const WRITES = ["create_date_hold", "cancel_date_hold", "request_booking", "request_reschedule", "request_tour"];

describe("tool surface", () => {
  it("lists four read tools and five write tools, each titled and annotated", async () => {
    const client = await clientFor(calendarAt(NOW).cal);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...READS, ...WRITES].sort());
    for (const t of tools) {
      expect(t.title, t.name).toBeTruthy();
      expect(t.description?.length, t.name).toBeLessThanOrEqual(160);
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
      expect(tools).toHaveLength(9);
      expect([...seen].length, mode).toBeGreaterThan(0);
      for (const v of seen) expect(v, mode).toMatch(era);
    }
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
    const open = (await call(client, "search_open_dates", { venue_id: "alte-druckerei-berlin" })).data;
    const [first, second] = open.offers[0].slots;
    const offer_id = "alte-druckerei-evening";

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
    const after = (await call(client, "search_open_dates", { venue_id: "alte-druckerei-berlin", limit: 50 })).data;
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
});

function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
