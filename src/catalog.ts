// The fake venues, loaded from fixtures/venues.json. Nothing here is real.
import data from "../fixtures/venues.json";

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export interface Venue {
  venue_id: string;
  offer_id: string;
  name: string;
  website: string;
  city: string;
  country: string;
  jurisdiction: string;
  tz: string;
  currency: string;
  capacity: number;
  hire: { starts_local: string; length: string; day_rates: Partial<Record<Weekday, number>> };
  contest_window: string;
  deposit_percent: number;
  balance_due: { after_window_close: string; how: string };
  instrument: { type: InstrumentType; backs: "balance" } | null;
  on_instrument_lapse: { renew: string } | { fallback: "agreed_fee" } | null;
  no_show: { fee: "deposit"; grace_period: string };
  withdrawal: { rule: "none"; basis: string };
  tours: { days: Weekday[]; starts_local: string; length: string };
}

// How many days an online card authorization can be captured, as Stripe
// documents it (https://docs.stripe.com/payments/place-a-hold-on-a-payment-method,
// https://docs.stripe.com/payments/extended-authorization). The same names and
// numbers as booked-services-kit, so both sides compute the same expiry.
export const AUTH_VALIDITY_DAYS = {
  visa_online_authorization: 7,
  mastercard_extended_authorization: 30,
} as const;
export type InstrumentType = keyof typeof AUTH_VALIDITY_DAYS;

export const VENUES: Venue[] = data.venues as Venue[];

export function venueById(id: string): Venue | undefined {
  return VENUES.find((v) => v.venue_id === id);
}

export function venueByOffer(offerId: string): Venue | undefined {
  return VENUES.find((v) => v.offer_id === offerId);
}
