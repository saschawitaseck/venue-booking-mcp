# Venue Booking Demo

This extension connects Gemini CLI to a demo MCP server for event venues. The four venues, their dates and their prices are made up. Nothing done here books a real venue or charges anyone.

## What the tools do

- `list_venues`: the four venues, with city, time zone, currency, capacity and hire days.
- `search_open_dates`: open dates per venue, by date range and guest count, each with its day rate. Dates run from 14 to 180 days ahead and are local to the venue.
- `get_quote_range`: the lowest and highest day rate, with the deposit, balance, no-show and withdrawal terms.
- `list_tours`: open viewing slots at one venue in the next six weeks.
- `create_date_hold`: holds one date for 15 minutes. A second hold on the same date is refused. The hold lapses on its own; `cancel_date_hold` releases it sooner.
- `request_booking` turns a hold into a booking request, `request_reschedule` moves that request to another open date, and `request_tour` asks for a viewing. Each goes to the venue owner and stops at "pending owner approval". No tool confirms a booking.

No owner sits behind the demo, so a request is never approved. It lapses 15 minutes after it was sent, or last moved, and the date opens again.

## How to answer with it

- For a venue, quote the range from `get_quote_range`; for one date, its day rate from `search_open_dates`. Do not turn a range into one number.
- Amounts come in the currency's minor unit: cents, or whole yen for JPY. Convert before you show them: 320000 in EUR is €3,200.
- Give each hold a new `idempotency_key`, such as a UUID, and send the same key on a retry. While the hold lasts, the retry gets the same hold back instead of a refusal. Once the hold has lapsed, been cancelled or been used, the old key is refused; hold again with a new one.
- When you place a hold, give the time it lapses as the server returns it, in the venue's time zone.
- After a request is sent, say that it is pending and that the venue owner decides. Never call it booked or confirmed.
- If a date is taken, search nearby dates instead of guessing.
- Take deposit, no-show and withdrawal terms only from the server. If a term is missing, say so.
- The tools take no names, emails or card details. Do not ask for them.

## Try

- Which demo venues have a free Saturday in the next two months for 100 guests?
- Hold the first open Friday at L'Ancienne Imprimerie and tell me when the hold lapses.
- What deposit, balance and no-show terms would Lantern Hall ask for?

Setup, source and the lifecycle checks are in this repository's README.
