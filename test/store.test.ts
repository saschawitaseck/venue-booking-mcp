import { describe, expect, it } from "vitest";
import { Calendar, emptyState, MAX_ENDED_KEYS, MAX_OPEN_ITEMS } from "../src/store";
import { addDuration, formatInstant, zonedInstant } from "../src/time";
import { calendarAt } from "./helpers";

const NOW = "2026-12-08T10:00:00+01:00";
const MIN = 60_000;

function book(cal: ReturnType<typeof calendarAt>["cal"], offer_id: string, slot_id: string) {
  const h = cal.createDateHold({ offer_id, slot_id });
  return cal.requestBooking({ hold_id: h.hold_id });
}

describe("instants", () => {
  it("carries the venue's offset across daylight-saving changes", () => {
    // Melbourne leaves DST on Sun 4 Apr 2027; Austin enters it on Sun 14 Mar 2027
    expect(formatInstant(zonedInstant("2027-04-02", "18:30", "Australia/Melbourne"), "Australia/Melbourne")).toBe(
      "2027-04-02T18:30:00+11:00",
    );
    expect(formatInstant(zonedInstant("2027-04-09", "18:30", "Australia/Melbourne"), "Australia/Melbourne")).toBe(
      "2027-04-09T18:30:00+10:00",
    );
    expect(formatInstant(zonedInstant("2027-03-12", "18:00", "America/Chicago"), "America/Chicago")).toBe(
      "2027-03-12T18:00:00-06:00",
    );
    expect(formatInstant(zonedInstant("2027-03-19", "18:00", "America/Chicago"), "America/Chicago")).toBe(
      "2027-03-19T18:00:00-05:00",
    );
  });

  it("restates F across a DST change as an instant, not a clock time", () => {
    const { cal } = calendarAt("2027-02-01T10:00:00+11:00");
    const rec = book(cal, "tram-shed-evening", "2027-04-02");
    const moved = cal.requestReschedule({ booking_id: rec.booking_id, slot_id: "2027-04-09" });
    // Window closes Fri 2 Apr 23:30 +11:00. The 2-day contest window crosses the end of DST
    // (Sun 4 Apr, 03:00 -> 02:00), so it ends at 23:30 local on Sun 4 Apr: 49 hours, not 48.
    expect(rec.final_not_before).toBe("2027-04-04T23:30:00+10:00");
    const close = Date.parse("2027-04-02T23:30:00+11:00");
    expect(Date.parse(rec.final_not_before) - close).toBe(49 * 60 * MIN);
    // The week after, no DST change inside the window: 48 hours
    expect(moved.final_not_before).toBe("2027-04-11T23:30:00+10:00");
    expect(Date.parse(moved.final_not_before) - Date.parse("2027-04-09T23:30:00+10:00")).toBe(48 * 60 * MIN);
  });
});

describe("calendar days", () => {
  it("P1D is a calendar day in the venue's zone: 23, 24 or 25 hours", () => {
    const H = 60 * MIN;
    const at = (iso: string) => Date.parse(iso);
    // Austin springs forward Sun 14 Mar 2027, Melbourne falls back Sun 4 Apr 2027
    expect(
      addDuration(at("2027-03-13T12:00:00-06:00"), "P1D", "America/Chicago") - at("2027-03-13T12:00:00-06:00"),
    ).toBe(23 * H);
    expect(
      addDuration(at("2027-04-03T12:00:00+11:00"), "P1D", "Australia/Melbourne") - at("2027-04-03T12:00:00+11:00"),
    ).toBe(25 * H);
    expect(addDuration(at("2027-01-10T12:00:00+01:00"), "P1D", "Europe/Paris") - at("2027-01-10T12:00:00+01:00")).toBe(
      24 * H,
    );
    // hours stay exact
    expect(
      addDuration(at("2027-03-14T00:30:00-06:00"), "PT5H", "America/Chicago") - at("2027-03-14T00:30:00-06:00"),
    ).toBe(5 * H);
  });
});

describe("money", () => {
  it("keeps whole yen and cents as integers that add up", () => {
    const { cal } = calendarAt(NOW);
    for (const [offer, slot] of [
      ["kawabata-room-day", "2027-01-17"],
      ["lantern-hall-evening", "2027-01-15"],
    ]) {
      const rec = book(cal, offer, slot);
      const [dep, bal] = rec.payment.schedules;
      expect(Number.isInteger(dep.amount) && Number.isInteger(bal.amount)).toBe(true);
      expect(dep.amount + bal.amount).toBe(rec.price.amount);
    }
  });

  it("reports a price range from the fixture day rates", () => {
    const { cal } = calendarAt(NOW);
    const q = cal.getQuoteRange({ venue_id: "ancienne-imprimerie-lyon" });
    expect(q.range).toEqual({ min: 240000, max: 380000 });
    expect(q.currency).toBe("EUR");
  });
});

describe("payment instrument against F", () => {
  it("a 30-day authorization outlives F for a near date and lapses before F for a far one", () => {
    const { cal } = calendarAt(NOW);
    const near = book(cal, "lantern-hall-evening", "2026-12-26");
    expect(Date.parse(near.payment.instrument?.expires_at ?? "")).toBeGreaterThan(Date.parse(near.final_not_before));
    const far = book(cal, "lantern-hall-evening", "2027-03-19");
    expect(Date.parse(far.payment.instrument?.expires_at ?? "")).toBeLessThan(Date.parse(far.final_not_before));
    expect(far.payment.on_instrument_lapse).toHaveProperty("renew");
  });

  it("a reschedule keeps the original authorization time, so a later date can outrun it", () => {
    const { cal } = calendarAt(NOW);
    const rec = book(cal, "lantern-hall-evening", "2026-12-26");
    const moved = cal.requestReschedule({ booking_id: rec.booking_id, slot_id: "2027-02-26" });
    expect(moved.payment.instrument?.authorized_at).toBe(rec.payment.instrument?.authorized_at);
    expect(Date.parse(moved.payment.instrument?.expires_at ?? "")).toBeLessThan(Date.parse(moved.final_not_before));
  });
});

describe("demo lifetimes and bounds", () => {
  it("a hold lapses after 15 minutes and the date reopens", () => {
    const { cal, advance } = calendarAt(NOW);
    const h = cal.createDateHold({ offer_id: "tram-shed-evening", slot_id: "2027-01-15" });
    advance(15 * MIN);
    expect(() => cal.requestBooking({ hold_id: h.hold_id })).toThrow(/expired or already used/);
    expect(cal.createDateHold({ offer_id: "tram-shed-evening", slot_id: "2027-01-15" }).status).toBe("held");
  });

  it("a booking request lapses after 15 minutes, because no owner answers", () => {
    const { cal, advance } = calendarAt(NOW);
    const rec = book(cal, "tram-shed-evening", "2027-01-15");
    advance(15 * MIN);
    expect(() => cal.requestReschedule({ booking_id: rec.booking_id, slot_id: "2027-01-16" })).toThrow(/lapsed/);
  });

  it("refuses dates inside the 14-day lead time and outside hire days", () => {
    const { cal } = calendarAt(NOW);
    expect(() => cal.createDateHold({ offer_id: "lantern-hall-evening", slot_id: "2026-12-11" })).toThrow(/not open/);
    expect(() => cal.createDateHold({ offer_id: "lantern-hall-evening", slot_id: "2027-01-13" })).toThrow(/not open/);
  });

  it("stops at a fixed number of open items", () => {
    const { cal } = calendarAt(NOW);
    for (let i = 0; i < MAX_OPEN_ITEMS; i++) cal.state.cancelled[`hold_x${i}`] = Date.parse(NOW);
    expect(() => cal.createDateHold({ offer_id: "lantern-hall-evening", slot_id: "2027-01-15" })).toThrow(/full/);
  });
});

describe("idempotency keys", () => {
  it("a key outlives its hold: a late retry is refused, not given a second hold", () => {
    const { cal, advance } = calendarAt(NOW);
    const args = { offer_id: "tram-shed-evening", slot_id: "2027-01-15", idempotency_key: "k".repeat(16) };
    const first = cal.createDateHold(args);
    advance(15 * MIN);
    expect(() => cal.createDateHold(args)).toThrow(`(${first.hold_id}) has expired; use a new key to hold again`);
    expect(cal.state.holds).toEqual({});
    advance(24 * 60 * MIN - 15 * MIN); // KEY_TTL after the first call: the key is forgotten
    expect(cal.createDateHold(args).hold_id).not.toBe(first.hold_id);
  });

  it("says why a kept key's hold is gone: cancelled, used or expired", () => {
    const { cal, advance } = calendarAt(NOW);
    const hold = (slot_id: string, idempotency_key: string) =>
      cal.createDateHold({ offer_id: "tram-shed-evening", slot_id, idempotency_key });
    const a = hold("2027-01-15", "a".repeat(16));
    const b = hold("2027-01-16", "b".repeat(16));
    hold("2027-01-22", "c".repeat(16));
    cal.cancelDateHold({ hold_id: a.hold_id });
    cal.requestBooking({ hold_id: b.hold_id });
    advance(20 * MIN); // the cancel record (15 minutes) is gone; the keys are not
    const retry = (slot_id: string, key: string) => () => hold(slot_id, key);
    expect(retry("2027-01-15", "a".repeat(16))).toThrow(`(${a.hold_id}) is cancelled`);
    expect(retry("2027-01-16", "b".repeat(16))).toThrow(`(${b.hold_id}) is already used`);
    expect(retry("2027-01-22", "c".repeat(16))).toThrow("has expired");
  });

  it("remembers at most MAX_ENDED_KEYS keys of holds that are gone, and a replay needs no room", () => {
    const { cal } = calendarAt(NOW);
    const answer = cal.createDateHold({
      offer_id: "tram-shed-evening",
      slot_id: "2027-01-15",
      idempotency_key: "k".repeat(16),
    });
    const kept = cal.state.keys["k".repeat(16)];
    for (let i = 0; i < MAX_ENDED_KEYS; i++)
      cal.state.keys[`kept-${i}`] = {
        ...kept,
        answer: { ...kept.answer, hold_id: `hold_gone${i}` },
        ended: "cancelled",
      };
    const args = { offer_id: "lantern-hall-evening", slot_id: "2027-01-15" };
    expect(() => cal.createDateHold({ ...args, idempotency_key: "n".repeat(16) })).toThrow(/remembering as many/);
    expect(cal.createDateHold({ ...args }).status).toBe("held"); // no key: still fine
    expect(
      cal.createDateHold({ offer_id: "tram-shed-evening", slot_id: "2027-01-15", idempotency_key: "k".repeat(16) }),
    ).toEqual(answer);
  });

  it("does not count keys of cancelled holds toward the key bound, and still refuses their late retry", () => {
    const { cal, advance } = calendarAt(NOW);
    const args = { offer_id: "tram-shed-evening", slot_id: "2027-01-15" };
    for (let i = 0; i < MAX_OPEN_ITEMS; i++) {
      if (i > 0 && i % 250 === 0) advance(16 * MIN); // let the cancel records (15 minutes) make room
      const h = cal.createDateHold({ ...args, idempotency_key: `released-${String(i).padStart(8, "0")}` });
      cal.cancelDateHold({ hold_id: h.hold_id });
    }
    expect(cal.createDateHold({ ...args, idempotency_key: "n".repeat(16) }).status).toBe("held");
    expect(() => cal.createDateHold({ ...args, idempotency_key: "released-00000000" })).toThrow(
      "(hold_1) is cancelled; use a new key to hold again",
    );
  });

  it("treats a key named like an Object.prototype member as a new key", () => {
    const { cal } = calendarAt(NOW);
    const args = { offer_id: "tram-shed-evening", slot_id: "2027-01-15", idempotency_key: "propertyIsEnumerable" };
    expect(cal.createDateHold(args)).toEqual(cal.createDateHold(args));
  });

  it.each(["__proto__", "constructor", "toString"])(
    "stores %s as an idempotency_key: the second call returns the first hold, also after a save and load",
    (key) => {
      const { cal } = calendarAt(NOW);
      const args = { offer_id: "tram-shed-evening", slot_id: "2027-01-15", idempotency_key: key };
      const first = cal.createDateHold(args);
      expect(cal.createDateHold(args)).toEqual(first);
      expect(Object.keys(cal.state.holds)).toEqual([first.hold_id]);
      expect(Object.getPrototypeOf(cal.state.keys)).toBe(Object.prototype);
      for (const saved of [JSON.parse(JSON.stringify(cal.state)), structuredClone(cal.state)]) {
        const loaded = new Calendar(saved, () => Date.parse(NOW));
        expect(loaded.createDateHold(args)).toEqual(first);
        expect(Object.keys(loaded.state.holds)).toEqual([first.hold_id]);
      }
    },
  );

  it("keeps no key for a keyed request that was refused before a hold existed", () => {
    const { cal } = calendarAt(NOW);
    const key = "r".repeat(16);
    // inside the 14-day lead time: refused before any hold is made
    expect(() =>
      cal.createDateHold({ offer_id: "tram-shed-evening", slot_id: "2026-12-10", idempotency_key: key }),
    ).toThrow(/is not open/);
    expect(cal.state.keys).toEqual({});
    // the key was never taken, so it holds an open date afterwards
    expect(
      cal.createDateHold({ offer_id: "tram-shed-evening", slot_id: "2027-01-15", idempotency_key: key }).status,
    ).toBe("held");
  });

  it("keeps no key for a keyed request refused by a full calendar or by the key bound", () => {
    const { cal } = calendarAt(NOW);
    for (let i = 0; i < MAX_OPEN_ITEMS; i++) cal.state.cancelled[`hold_old${i}`] = Date.parse(NOW);
    const args = { offer_id: "tram-shed-evening", slot_id: "2027-01-15", idempotency_key: "f".repeat(16) };
    expect(() => cal.createDateHold(args)).toThrow(/calendar is full/);
    expect(cal.state.keys).toEqual({});
    cal.state.cancelled = {};
    for (let i = 0; i < MAX_ENDED_KEYS; i++)
      cal.state.keys[`kept-${i}`] = {
        offer_id: "lantern-hall-evening",
        slot_id: "2027-01-15",
        answer: {
          hold_id: `hold_gone${i}`,
          offer_id: "lantern-hall-evening",
          slot_id: "2027-01-15",
          status: "held",
          expires_at: NOW,
        },
        created_ms: Date.parse(NOW),
        ended: "cancelled",
      };
    expect(() => cal.createDateHold(args)).toThrow(/remembering as many/);
    expect(Object.hasOwn(cal.state.keys, args.idempotency_key)).toBe(false);
    expect(Object.keys(cal.state.keys)).toHaveLength(MAX_ENDED_KEYS);
  });

  it("loads a calendar saved before idempotency keys existed", () => {
    const saved = JSON.parse(JSON.stringify(emptyState()));
    delete saved.keys;
    const cal = new Calendar(saved, () => Date.parse(NOW));
    const args = { offer_id: "tram-shed-evening", slot_id: "2027-01-15", idempotency_key: "k".repeat(16) };
    expect(cal.createDateHold(args)).toEqual(cal.createDateHold(args));
  });
});

describe("calendar days agree with Temporal", () => {
  it("matches Temporal.ZonedDateTime.add for every day of 2027 in all four venue zones, gaps and overlaps included", async () => {
    const { Temporal } = await import("temporal-polyfill");
    const zones = ["America/Chicago", "Europe/Paris", "Asia/Tokyo", "Australia/Melbourne"];
    const durations = ["P1D", "P2D", "P14D", "PT5H", "PT6H", "PT15M"];
    let checked = 0;
    for (const tz of zones) {
      for (let day = 0; day < 365; day++) {
        const date = new Date(Date.UTC(2027, 0, 1 + day)).toISOString().slice(0, 10);
        for (const time of ["23:30", "02:30", "01:30"]) {
          // 02:30 falls in a spring-forward gap and 01:30 or 02:30 in a fall-back overlap on some days
          const start = zonedInstant(date, time, tz);
          const z = Temporal.Instant.fromEpochMilliseconds(start).toZonedDateTimeISO(tz);
          for (const d of durations) {
            expect(addDuration(start, d, tz), `${tz} ${date} ${time} + ${d}`).toBe(
              z.add(Temporal.Duration.from(d)).epochMilliseconds,
            );
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(4 * 365 * 3 * 6);
  });

  it("puts F for an Austin event on the spring-forward weekend 47 hours after the window closes", () => {
    const { cal } = calendarAt("2027-02-01T10:00:00-06:00");
    const rec = book(cal, "lantern-hall-evening", "2027-03-12");
    expect(rec.final_not_before).toBe("2027-03-14T23:00:00-05:00");
    expect(Date.parse(rec.final_not_before) - Date.parse("2027-03-12T23:00:00-06:00")).toBe(47 * 60 * MIN);
  });
});
