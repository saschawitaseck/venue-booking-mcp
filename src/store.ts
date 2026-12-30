// The demo calendar: holds, booking requests and tour requests on the fake
// venues. Pure logic over a JSON-serializable state, so the Worker can keep it
// in a Durable Object and the tests can run it in memory with a pinned clock.
//
// Nothing is ever confirmed here. Every write ends in "pending_owner_approval",
// and because the demo has no owner on the other end, requests lapse.

import { AUTH_VALIDITY_DAYS, VENUES, type Venue, venueById, venueByOffer, type Weekday } from "./catalog";
import { addDays, addDuration, durationMs, formatInstant, localDate, zonedInstant } from "./time";

export const HOLD_TTL = "PT15M"; // a date hold, demo length
export const KEY_TTL = "PT24H"; // how long an idempotency_key is remembered: longer than the hold it made, so a late retry is recognised
export const REQUEST_TTL = "PT15M"; // how long a demo request waits for an owner who never answers
export const LEAD_DAYS = 14; // first bookable date, counted from today at the venue
export const HORIZON_DAYS = 180; // last bookable date
export const MAX_OPEN_ITEMS = 500; // bound on the demo's stored state
// Bound on kept keys whose hold is gone (cancelled, used or expired), so the saved
// state stays small. Keys of live holds need no bound of their own: MAX_OPEN_ITEMS
// already bounds the holds. 500 holds made and released inside a day must not lock
// keyed holds out, so the bound is set well above what a day of normal use leaves.
export const MAX_ENDED_KEYS = 5 * MAX_OPEN_ITEMS;

export class DemoError extends Error {}

interface Hold {
  hold_id: string;
  offer_id: string;
  slot_id: string;
  created_ms: number;
  expires_ms: number;
}
type HeldAnswer = { hold_id: string; offer_id: string; slot_id: string; status: "held"; expires_at: string };
interface KeptKey {
  offer_id: string;
  slot_id: string;
  answer: HeldAnswer;
  created_ms: number;
  ended?: "cancelled" | "used"; // why the hold is gone, when it did not simply expire
}
interface BookingRequest {
  booking_id: string;
  offer_id: string;
  slot_id: string;
  version: number;
  requested_ms: number;
  restated_ms: number | null;
  lapses_ms: number;
}
interface TourRequest {
  tour_request_id: string;
  venue_id: string;
  tour_slot_id: string;
  party_size: number;
  requested_ms: number;
  lapses_ms: number;
}
export interface State {
  holds: Record<string, Hold>;
  requests: Record<string, BookingRequest>;
  tours: Record<string, TourRequest>;
  cancelled: Record<string, number>; // hold_id -> when, kept for one hold TTL so a repeated cancel answers the same
  keys: Record<string, KeptKey>; // idempotency_key -> the hold it created, kept for KEY_TTL so a retry is recognised even after the hold lapsed
}

export function emptyState(): State {
  return { holds: {}, requests: {}, tours: {}, cancelled: {}, keys: {} };
}

export type Clock = () => number;
export type Ids = (prefix: string) => string;

export const randomIds: Ids = (prefix) => `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;

export class Calendar {
  constructor(
    public state: State,
    private now: Clock = Date.now,
    private ids: Ids = randomIds,
  ) {
    state.keys ??= {}; // state saved before idempotency keys existed has none
  }

  // ------------------------------------------------------------------ reads

  listVenues() {
    return {
      venues: VENUES.map((v) => ({
        venue_id: v.venue_id,
        offer_id: v.offer_id,
        name: v.name,
        website: v.website,
        city: v.city,
        country: v.country,
        tz: v.tz,
        currency: v.currency,
        capacity: v.capacity,
        hire_days: Object.keys(v.hire.day_rates),
        hire_starts_local: v.hire.starts_local,
        hire_length: v.hire.length,
      })),
      note: "Fake venues for a demo. Nothing here can be booked for real.",
    };
  }

  searchOpenDates(args: { venue_id?: string; from?: string; to?: string; guests?: number; limit?: number }) {
    this.expire();
    const venues = args.venue_id ? [this.venue(args.venue_id)] : VENUES;
    const limit = args.limit ?? 8;
    const offers = venues
      .filter((v) => args.guests === undefined || args.guests <= v.capacity)
      .map((v) => ({
        offer_id: v.offer_id,
        venue_id: v.venue_id,
        name: v.name,
        currency: v.currency,
        slots: this.openDates(v, args.from, args.to)
          .slice(0, limit)
          .map((date) => {
            const start = zonedInstant(date, v.hire.starts_local, v.tz);
            return {
              slot_id: date,
              starts_at: formatInstant(start, v.tz),
              ends_at: formatInstant(start + durationMs(v.hire.length), v.tz),
              price: { amount: this.dayRate(v, date), currency: v.currency },
            };
          }),
      }));
    return { offers };
  }

  getQuoteRange(args: { venue_id?: string; offer_id?: string; from?: string; to?: string }) {
    this.expire();
    if (!args.offer_id && !args.venue_id)
      throw new DemoError("give a venue_id or an offer_id (list_venues shows both)");
    const v = args.offer_id ? this.offer(args.offer_id) : this.venue(args.venue_id ?? "");
    const dates = this.openDates(v, args.from, args.to);
    if (dates.length === 0) throw new DemoError("no open dates in that range");
    const rates = dates.map((d) => this.dayRate(v, d));
    return {
      venue_id: v.venue_id,
      offer_id: v.offer_id,
      currency: v.currency,
      range: { min: Math.min(...rates), max: Math.max(...rates) },
      open_dates_counted: dates.length,
      basis: "Fixed fake day rates for the open dates in the range. Not a quote engine.",
      terms: {
        deposit_percent: v.deposit_percent,
        balance: v.balance_due.how,
        hire_length: v.hire.length,
        contest_window: v.contest_window,
        withdrawal: v.withdrawal,
        no_show: { fee: "the deposit", grace_period: v.no_show.grace_period },
        instrument: v.instrument ? { type: v.instrument.type, backs: v.instrument.backs } : null,
        on_instrument_lapse: v.on_instrument_lapse,
      },
    };
  }

  listTours(args: { venue_id: string; limit?: number }) {
    this.expire();
    const v = this.venue(args.venue_id);
    const taken = new Set(
      Object.values(this.state.tours)
        .filter((t) => t.venue_id === v.venue_id)
        .map((t) => t.tour_slot_id),
    );
    const today = localDate(this.now(), v.tz).date;
    const out = [];
    for (let i = 2; i <= 42 && out.length < (args.limit ?? 6); i++) {
      const date = addDays(today, i);
      if (!v.tours.days.includes(weekdayOf(date))) continue;
      const id = `${date}T${v.tours.starts_local}`;
      if (taken.has(id)) continue;
      const start = zonedInstant(date, v.tours.starts_local, v.tz);
      out.push({ tour_slot_id: id, starts_at: formatInstant(start, v.tz), length: v.tours.length });
    }
    return { venue_id: v.venue_id, tour_slots: out };
  }

  // ----------------------------------------------------------------- writes

  /**
   * With an idempotency_key, a retry gets the first answer back instead of a
   * refusal, so a caller that lost the reply can't strand its own hold. The key
   * is the only thing that ties a retry to the first call (there are no
   * accounts), so it works like the hold_id: whoever has it has the hold.
   */
  createDateHold(args: { offer_id: string; slot_id: string; idempotency_key?: string }): HeldAnswer {
    this.expire();
    const key = args.idempotency_key;
    const kept = key === undefined ? undefined : own(this.state.keys, key);
    if (kept) {
      if (kept.offer_id !== args.offer_id || kept.slot_id !== args.slot_id)
        throw new DemoError(
          `that idempotency_key already holds ${kept.slot_id} on ${kept.offer_id}; use a new key for another date`,
        );
      const id = kept.answer.hold_id;
      if (!own(this.state.holds, id)) {
        const lapsed = kept.created_ms + durationMs(HOLD_TTL) <= this.now();
        const why = kept.ended ?? (Object.hasOwn(this.state.cancelled, id) ? "cancelled" : lapsed ? "expired" : "used");
        const is = { cancelled: "is cancelled", used: "is already used", expired: "has expired" }[why];
        throw new DemoError(`the hold made with that idempotency_key (${id}) ${is}; use a new key to hold again`);
      }
      return { ...kept.answer };
    }
    const v = this.offer(args.offer_id);
    this.assertOpen(v, args.slot_id);
    this.assertRoom();
    // A refused call stores nothing: the key is written only once the hold exists,
    // so a call that throws before that leaves no key, live or ended.
    if (key !== undefined && this.endedKeys() >= MAX_ENDED_KEYS)
      throw new DemoError("the demo is remembering as many idempotency_keys as it can; try again later");
    const now = this.now();
    const hold: Hold = {
      hold_id: this.ids("hold"),
      offer_id: v.offer_id,
      slot_id: args.slot_id,
      created_ms: now,
      expires_ms: now + durationMs(HOLD_TTL),
    };
    put(this.state.holds, hold.hold_id, hold);
    const answer: HeldAnswer = {
      hold_id: hold.hold_id,
      offer_id: hold.offer_id,
      slot_id: hold.slot_id,
      status: "held",
      expires_at: formatInstant(hold.expires_ms, v.tz),
    };
    if (key !== undefined)
      put(this.state.keys, key, { offer_id: hold.offer_id, slot_id: hold.slot_id, answer, created_ms: now });
    return { ...answer };
  }

  cancelDateHold(args: { hold_id: string }) {
    this.expire();
    const when = own(this.state.cancelled, args.hold_id);
    if (when !== undefined)
      return { hold_id: args.hold_id, status: "cancelled", cancelled_at: new Date(when).toISOString() };
    const h = own(this.state.holds, args.hold_id);
    if (!h) throw new DemoError(`unknown, expired or already used hold ${args.hold_id}`);
    delete this.state.holds[args.hold_id];
    this.endKey(args.hold_id, "cancelled");
    put(this.state.cancelled, args.hold_id, this.now());
    return { hold_id: args.hold_id, status: "cancelled", cancelled_at: new Date(this.now()).toISOString() };
  }

  requestBooking(args: { hold_id: string }) {
    this.expire();
    const h = own(this.state.holds, args.hold_id);
    if (!h) throw new DemoError(`unknown, expired or already used hold ${args.hold_id}`);
    delete this.state.holds[args.hold_id];
    this.endKey(args.hold_id, "used");
    const now = this.now();
    const req: BookingRequest = {
      booking_id: this.ids("bk"),
      offer_id: h.offer_id,
      slot_id: h.slot_id,
      version: 1,
      requested_ms: now,
      restated_ms: null,
      lapses_ms: now + durationMs(REQUEST_TTL),
    };
    put(this.state.requests, req.booking_id, req);
    return this.record(req);
  }

  requestReschedule(args: { booking_id: string; slot_id: string }) {
    this.expire();
    const req = own(this.state.requests, args.booking_id);
    if (!req) throw new DemoError(`unknown or lapsed booking request ${args.booking_id}`);
    const v = this.offer(req.offer_id);
    if (args.slot_id === req.slot_id) throw new DemoError("that is already the requested date");
    this.assertOpen(v, args.slot_id);
    const now = this.now();
    req.slot_id = args.slot_id;
    req.version += 1;
    req.restated_ms = now;
    req.lapses_ms = now + durationMs(REQUEST_TTL);
    return this.record(req);
  }

  getBookingRequest(args: { booking_id: string }) {
    this.expire();
    const req = own(this.state.requests, args.booking_id);
    if (!req) throw new DemoError(`unknown or lapsed booking request ${args.booking_id}`);
    return this.record(req);
  }

  requestTour(args: { venue_id: string; tour_slot_id: string; party_size?: number }) {
    this.expire();
    const v = this.venue(args.venue_id);
    const open = this.listTours({ venue_id: v.venue_id, limit: 100 }).tour_slots;
    const slot = open.find((s) => s.tour_slot_id === args.tour_slot_id);
    if (!slot) throw new DemoError(`tour slot ${args.tour_slot_id} is not open at ${v.venue_id}`);
    this.assertRoom();
    const now = this.now();
    const t: TourRequest = {
      tour_request_id: this.ids("tour"),
      venue_id: v.venue_id,
      tour_slot_id: args.tour_slot_id,
      party_size: args.party_size ?? 1,
      requested_ms: now,
      lapses_ms: now + durationMs(REQUEST_TTL),
    };
    put(this.state.tours, t.tour_request_id, t);
    return {
      tour_request_id: t.tour_request_id,
      venue_id: v.venue_id,
      starts_at: slot.starts_at,
      party_size: t.party_size,
      status: "pending_owner_approval",
      respond_by: formatInstant(t.lapses_ms, v.tz),
      note: "Demo: no owner answers, so this request lapses at respond_by.",
    };
  }

  // ---------------------------------------------------------------- records

  /** The booking record, in the shape booked-services-kit checks (docs/booking-record.md there). */
  record(req: BookingRequest) {
    const v = this.offer(req.offer_id);
    const tz = v.tz;
    const price = this.dayRate(v, req.slot_id);
    const deposit = Math.round((price * v.deposit_percent) / 100);
    const balance = price - deposit;
    const start = zonedInstant(req.slot_id, v.hire.starts_local, tz);
    const close = start + durationMs(v.hire.length);
    // No withdrawal period at these venues, so F = window close + contest window.
    // Days count as calendar days in the venue's zone (see addDuration).
    const f = addDuration(close, v.contest_window, tz);
    let instrument = null;
    if (v.instrument) {
      const auth = req.requested_ms;
      instrument = {
        type: v.instrument.type,
        amount: balance,
        authorized_at: formatInstant(auth, tz),
        expires_at: formatInstant(auth + AUTH_VALIDITY_DAYS[v.instrument.type] * 86_400_000, tz),
      };
    }
    return {
      booking_id: req.booking_id,
      version: req.version,
      offer_id: v.offer_id,
      venue_id: v.venue_id,
      slot_id: req.slot_id,
      status: "pending_owner_approval",
      approval: {
        status: "pending_owner_approval",
        respond_by: formatInstant(req.lapses_ms, tz),
        note: "Demo: no owner answers, so this request lapses at respond_by. Nothing is charged.",
      },
      concluded_at: formatInstant(req.requested_ms, tz),
      restated_at: req.restated_ms === null ? null : formatInstant(req.restated_ms, tz),
      price: { amount: price, currency: v.currency },
      timing: {
        starts_at: formatInstant(start, tz),
        arrival_window: { opens_before: "PT0M", closes_after: v.hire.length },
        contest_window: v.contest_window,
        tz,
      },
      withdrawal: {
        rule: v.withdrawal.rule,
        jurisdiction: v.jurisdiction,
        tz,
        deadline: null,
        basis: v.withdrawal.basis,
      },
      payment: {
        schedules: [
          { kind: "deposit", amount: deposit, due_at: formatInstant(req.requested_ms, tz) },
          {
            kind: "balance",
            amount: balance,
            due_at: formatInstant(addDuration(close, v.balance_due.after_window_close, tz), tz),
          },
        ],
        instrument,
        on_instrument_lapse: v.on_instrument_lapse,
      },
      no_show: {
        fee: { amount: deposit, currency: v.currency },
        grace_period: v.no_show.grace_period,
        attendance_recorded_by: `${v.website}/.well-known/attendance`,
      },
      final_not_before: formatInstant(f, tz),
    };
  }

  // ---------------------------------------------------------------- helpers

  private venue(id: string): Venue {
    const v = venueById(id);
    if (!v) throw new DemoError(`unknown venue_id ${id}; list_venues shows the four demo venues`);
    return v;
  }

  private offer(id: string): Venue {
    const v = venueByOffer(id);
    if (!v) throw new DemoError(`unknown offer_id ${id}; list_venues shows each venue's offer_id`);
    return v;
  }

  private dayRate(v: Venue, date: string): number {
    const r = v.hire.day_rates[weekdayOf(date)];
    if (r === undefined) throw new DemoError(`${v.venue_id} does not hire out on ${date}`);
    return r;
  }

  private taken(offerId: string): Set<string> {
    const s = new Set<string>();
    for (const h of Object.values(this.state.holds)) if (h.offer_id === offerId) s.add(h.slot_id);
    for (const r of Object.values(this.state.requests)) if (r.offer_id === offerId) s.add(r.slot_id);
    return s;
  }

  private openDates(v: Venue, from?: string, to?: string): string[] {
    const today = localDate(this.now(), v.tz).date;
    const first = addDays(today, LEAD_DAYS);
    const last = addDays(today, HORIZON_DAYS);
    for (const [name, d] of [
      ["from", from],
      ["to", to],
    ] as const)
      if (d !== undefined && !isDate(d)) throw new DemoError(`${name} must be a real date as YYYY-MM-DD, got ${d}`);
    const start = from && from > first ? from : first;
    const end = to && to < last ? to : last;
    const taken = this.taken(v.offer_id);
    const out: string[] = [];
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (v.hire.day_rates[weekdayOf(d)] !== undefined && !taken.has(d)) out.push(d);
    }
    return out;
  }

  private assertOpen(v: Venue, slotId: string) {
    if (!isDate(slotId)) throw new DemoError(`slot_id must be a real date as YYYY-MM-DD, got ${slotId}`);
    if (!this.openDates(v, slotId, slotId).includes(slotId))
      throw new DemoError(
        `${slotId} is not open at ${v.venue_id} (held, requested, outside the bookable range, or not a hire day)`,
      );
  }

  private assertRoom() {
    const n =
      Object.keys(this.state.holds).length +
      Object.keys(this.state.requests).length +
      Object.keys(this.state.tours).length +
      Object.keys(this.state.cancelled).length;
    if (n >= MAX_OPEN_ITEMS) throw new DemoError("the demo calendar is full; try again in 15 minutes");
  }

  /**
   * Kept keys whose hold is gone. Only these are bounded; a late retry of any of them is refused.
   * A hold past its expires_ms never counts as live here: every call runs expire() first, which
   * removes it, so its key counts as ended. Ended keys are never evicted early; they leave only
   * when KEY_TTL has passed.
   */
  private endedKeys(): number {
    let n = 0;
    for (const kept of Object.values(this.state.keys)) if (!own(this.state.holds, kept.answer.hold_id)) n++;
    return n;
  }

  private endKey(hold_id: string, ended: "cancelled" | "used") {
    for (const kept of Object.values(this.state.keys)) if (kept.answer.hold_id === hold_id) kept.ended = ended;
  }

  /** Drop lapsed holds, requests and kept keys. Runs before every call. */
  expire() {
    const now = this.now();
    for (const [id, h] of Object.entries(this.state.holds)) if (h.expires_ms <= now) delete this.state.holds[id];
    for (const [id, r] of Object.entries(this.state.requests)) if (r.lapses_ms <= now) delete this.state.requests[id];
    for (const [id, t] of Object.entries(this.state.tours)) if (t.lapses_ms <= now) delete this.state.tours[id];
    for (const [id, c] of Object.entries(this.state.cancelled))
      if (c + durationMs(HOLD_TTL) <= now) delete this.state.cancelled[id];
    for (const [k, kept] of Object.entries(this.state.keys))
      if (kept.created_ms + durationMs(KEY_TTL) <= now) delete this.state.keys[k];
  }
}

/**
 * Look up an id in a stored record. Ids come from callers, so a plain index
 * would find Object.prototype members: "__proto__" or "toString" must answer
 * not found, like any other unknown id.
 */
function own<T>(record: Record<string, T>, id: string): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

/**
 * Store a value under an id that may come from a caller. A plain assignment of
 * "__proto__" would replace the record's prototype instead of storing an entry;
 * a defined property is an ordinary own entry, and JSON.stringify, JSON.parse and
 * structured clone (the Durable Object's storage) all keep it as one.
 */
function put<T>(record: Record<string, T>, id: string, value: T): void {
  Object.defineProperty(record, id, { value, writable: true, enumerable: true, configurable: true });
}

function isDate(d: string): boolean {
  const ms = Date.parse(`${d}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(d);
}

function weekdayOf(date: string): Weekday {
  return (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const)[new Date(`${date}T00:00:00Z`).getUTCDay()];
}
