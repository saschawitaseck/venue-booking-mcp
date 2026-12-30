# venue-booking-mcp

A small reference MCP server for booking event venues: four fake venues, a hosted demo, and every write stops at "pending owner approval".

It shows the shape a booking server can take for any MCP client: read tools apart from write tools, honest tool annotations, holds that expire, and a booking record that says when the sale can be final. All data is fake. Nothing is confirmed and nothing is charged.

- **Hosted demo:** `https://venue-booking-mcp.sascha-ab7.workers.dev/mcp` (Streamable HTTP, no sign-in)
- **Run it yourself:** Cloudflare Workers, or locally with `npx wrangler dev`
- **Check it:** the lifecycle checks in [booked-services-kit](https://github.com/saschawitaseck/booked-services-kit) pass against it (41 of 41 on 17 Dec 2026, below)

## Try the hosted demo in two minutes

No install and no sign-in. This lists the fake venues on the hosted demo:

```sh
curl -s https://venue-booking-mcp.sascha-ab7.workers.dev/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_venues","arguments":{}}}'
```

The reply is an event stream. Inside it, `list_venues` returns the four sample venues. Opening [the demo page](https://venue-booking-mcp.sascha-ab7.workers.dev/) in a browser shows the same server as plain text and points at `/mcp`. I ran the curl call against the live demo on 29 Dec 2026.

## Run it in 60 seconds

Needs Node.js 22.12 or later.

The latest release is version 0.4.0. To run the current version 0.5.0, install from a clone as shown below. From the [GitHub release](https://github.com/saschawitaseck/venue-booking-mcp/releases/tag/v0.4.0) (the package ships the Worker source; the release also includes `SHA256SUMS`):

```sh
mkdir venue-demo && cd venue-demo && npm init -y
npm install https://github.com/saschawitaseck/venue-booking-mcp/releases/download/v0.4.0/venue-booking-mcp-0.4.0.tgz
cd node_modules/venue-booking-mcp
npx --yes wrangler@4.171.1 dev          # serves http://127.0.0.1:8787/mcp
```

From a clone:

```sh
git clone https://github.com/saschawitaseck/venue-booking-mcp && cd venue-booking-mcp
npm ci
npx wrangler dev          # serves http://127.0.0.1:8787/mcp
```

The server runs on Cloudflare Workers (or locally in `wrangler dev`), so it is a remote MCP server: clients connect to its URL over Streamable HTTP. It has no stdio mode.

In a second terminal, list the tools and call one with the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) CLI:

```sh
npx @modelcontextprotocol/inspector@2.18.0 --cli http://127.0.0.1:8787/mcp --transport http --method tools/list
npx @modelcontextprotocol/inspector@2.18.0 --cli http://127.0.0.1:8787/mcp --transport http \
  --method tools/call --tool-name get_quote_range --tool-arg venue_id=ancienne-imprimerie-lyon
```

No Cloudflare account is needed for this; `wrangler dev` runs the Worker and its Durable Object on your machine.

## Connect it to a client

Use the hosted demo URL, or your own deployment's URL, including the `/mcp` path.

- **Gemini CLI**: `gemini extensions install https://github.com/saschawitaseck/venue-booking-mcp`
- **Any MCP client**: add the URL as a remote MCP server (Streamable HTTP). The server answers both the 2026-07-28 protocol and 2025-era clients (stateless).

Then ask something like "Which of the demo venues are free on a Saturday in February, and what would the Lyon one cost?"

## Tools

Six read tools, then five write tools. Read tools carry `readOnlyHint: true`, and every tool that modifies data carries `destructiveHint: true`, so a client can ask the person before each write. Every write here carries it, even the ones that only add something.

| Tool                  | Does                                                                                             | readOnly | destructive | idempotent |
| --------------------- | ------------------------------------------------------------------------------------------------ | -------- | ----------- | ---------- |
| `list_venues`         | The four venues: city, time zone, currency, capacity, hire days                                  | true     | false       | true       |
| `search_open_dates`   | Open dates per venue with start, end and day rate; filter by venue, dates, guests                | true     | false       | true       |
| `get_quote_range`     | Lowest and highest day rate over open dates, plus deposit, balance, no-show and withdrawal terms | true     | false       | true       |
| `list_tours`          | Open viewing slots at one venue in the next six weeks                                            | true     | false       | true       |
| `get_booking_request` | A pending booking request by `booking_id`                                                        | true     | false       | true       |
| `show_venues`         | Sample venues or one venue's open dates, with a card view where the host can render it           | true     | false       | true       |
| `create_date_hold`    | Holds one date for 15 minutes; a second hold is refused, a same-key retry gets the first back    | false    | true        | false      |
| `cancel_date_hold`    | Releases a hold; repeating the call gives the same answer                                        | false    | true        | true       |
| `request_booking`     | Turns a hold into a booking request, pending owner approval; returns the booking record          | false    | true        | false      |
| `request_reschedule`  | Moves a pending request to another open date; same booking, new version, F restated              | false    | true        | false      |
| `request_tour`        | Asks for a viewing, pending owner approval                                                       | false    | true        | false      |

`openWorldHint` is `false` on all of them: the server talks to nothing outside itself. No tool takes a name, email address, phone number or card, so the calendar holds no personal data. Errors say what to fix ("2027-01-13 is not open at lantern-hall-austin (held, requested, outside the bookable range, or not a hire day)").

**Retrying a hold.** If the reply to `create_date_hold` is lost, the caller can't tell whether it holds the date. Pass `idempotency_key` (a new UUID per date), and a retry with the same key gets the first answer back: same `hold_id`, same `expires_at`, nothing new placed. Another caller, or the same key for another date, is still refused. A key is remembered for 24 hours, so a retry after the hold lapsed is refused as `expired`, `cancelled` or `already used` and places nothing. Up to 2,500 ended keys are kept, so more than 2,500 holds released in one day refuse new keyed holds until the oldest key ages out. This follows [draft-ietf-httpapi-idempotency-key-header](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/), as a tool argument.

## The venues

| Venue                 | Where                | Currency | Hire                       | Deposit | What backs the balance                                           |
| --------------------- | -------------------- | -------- | -------------------------- | ------- | ---------------------------------------------------------------- |
| Lantern Hall          | Austin, Texas, US    | USD      | Fri, Sat from 18:00, 5 h   | 25%     | a 30-day card authorization, renewed before it lapses            |
| L'Ancienne Imprimerie | Lyon, France         | EUR      | Thu to Sat from 19:00, 6 h | 30%     | nothing held; invoiced, due 14 days after                        |
| Kawabata Garden Room  | Osaka, Japan         | JPY      | Sat, Sun from 11:00, 4 h   | 50%     | a 7-day card authorization; if it lapses, the agreed fee applies |
| Tram Shed Loft        | Melbourne, Australia | AUD      | Fri, Sat from 18:30, 5 h   | 20%     | nothing held; paid on the night                                  |

All four are invented, on `.example` domains ([RFC 2606](https://www.rfc-editor.org/rfc/rfc2606)). They live in [`fixtures/venues.json`](fixtures/venues.json). Dates are a fixed weekly pattern from 14 to 180 days ahead; prices are fixed day rates. There is no availability or pricing logic to speak of, on purpose. Amounts are in the currency's minor unit: cents, and whole yen for JPY, which has none.

## The booking record

`request_booking` and `request_reschedule` return one record per version, in the shape [booked-services-kit](https://github.com/saschawitaseck/booked-services-kit/blob/main/docs/booking-record.md) checks. Every time is an instant with a UTC offset; every duration is ISO 8601. A real one from `scripts/record.ts`:

```json
{
  "booking_id": "bk_ca89de5860894f278373",
  "version": 1,
  "status": "pending_owner_approval",
  "approval": { "status": "pending_owner_approval", "respond_by": "2027-01-20T10:15:00+01:00" },
  "concluded_at": "2027-01-20T10:00:00+01:00",
  "restated_at": null,
  "price": { "amount": 320000, "currency": "EUR" },
  "timing": {
    "starts_at": "2027-03-26T19:00:00+01:00",
    "arrival_window": { "opens_before": "PT0M", "closes_after": "PT6H" },
    "contest_window": "P1D",
    "tz": "Europe/Paris"
  },
  "withdrawal": { "rule": "none", "jurisdiction": "FR-ARA", "tz": "Europe/Paris", "deadline": null },
  "payment": {
    "schedules": [
      { "kind": "deposit", "amount": 96000, "due_at": "2027-01-20T10:00:00+01:00" },
      { "kind": "balance", "amount": 224000, "due_at": "2027-04-10T01:00:00+02:00" }
    ],
    "instrument": null,
    "on_instrument_lapse": null
  },
  "no_show": {
    "fee": { "amount": 96000, "currency": "EUR" },
    "grace_period": "PT1H",
    "attendance_recorded_by": "https://ancienne-imprimerie.example/.well-known/attendance"
  },
  "final_not_before": "2027-03-28T01:00:00+01:00"
}
```

(Shortened: the full record also carries `offer_id`, `venue_id`, `slot_id`, a note, and the legal basis for `rule: "none"`.)

`final_not_before` is F, the earliest moment the booking can be final:

> **F = max(hire window close + contest window, withdrawal period end)**

A venue hired for a fixed date usually has no withdrawal right in the EU (Directive 2011/83/EU Art. 16(l)), so here F is the window close plus the contest window. Not legal advice.

## What the tests show

`npm test` (39 tests) runs the real MCP handler in-process with a pinned clock. `npm run e2e` starts the Worker in `wrangler dev` with empty state and checks it from outside. The e2e and booked-services-kit results below were re-run on 17 Dec 2026, on version 0.3.0, with the same outcomes as the 8 Dec run:

- **No double booking under load.** 50 MCP clients ask for the same date at the same moment: 1 hold granted, 49 refused. One Durable Object owns the calendar, and each hold checks and writes the date in one synchronous step inside it, so the check and the write can't interleave.
- **"P2D" is two calendar days, not 48 hours.** Days in a duration are read the way ISO 8601, RFC 5545 and JavaScript's Temporal read them: same wall clock, however many hours that is. A Melbourne event that ends Fri 2 Apr 2027 at 23:30 has its two-day contest window end Sun 4 Apr at 23:30, after clocks go back: 49 hours. In Austin, on the weekend clocks go forward, it is 47 hours. Each record names the venue's zone in `timing.tz`. booked-services-kit counts contest-window days the same way, and both records pass F1. Code that adds 48 hours to an instant is an hour off in both, in opposite directions. A test checks the date math against JavaScript's Temporal API (via `temporal-polyfill`) for every day of 2027, at three local times, in all four venue zones, for six durations, including times that fall in a clock-change gap or overlap: 26,280 sums, all equal.
- **The authorization is checked against F, not against the event.** Osaka's 7-day authorization lapses before F on every date, so the record names the agreed-fee fallback. Austin's 30-day one covers a date two weeks out but not one in March, so the record says how it is renewed. A reschedule keeps the original authorization time, which is how a later date can outrun it.
- **A web page can't reach your local server.** On localhost the server refuses any Host or Origin that isn't localhost (DNS rebinding); the e2e run sends a foreign Origin and gets 403.
- **A lost reply doesn't strand a hold.** The same client retrying `create_date_hold` with its `idempotency_key` gets the original `hold_id` back; a different client, with no key or its own, is still refused; 50 clients with their own keys asking at once get 1 hold and 49 refusals. Without a key, the retry is refused like a stranger's. A retry after the hold lapsed is refused as `expired` and places no second hold (`test/mcp.test.ts`, "retrying a hold over MCP"). Against the Worker, `npm run e2e` has the winner of the 50-client race retry five times at once with its key: each retry gets the original `hold_id` back.
- **Nothing confirms.** Every write answers `held`, `cancelled` or `pending_owner_approval`. Because no owner sits behind the demo, holds and requests lapse after 15 minutes and the dates reopen.
- **Lifecycle checks pass.** [booked-services-kit](https://github.com/saschawitaseck/booked-services-kit), run over Streamable HTTP with [`bsk-map.json`](bsk-map.json) to map its operation names to these tools. The excerpt is from the 8 Dec run; the 17 Dec run gave the same 41 passed:

```text
$ bsk mcp --url http://127.0.0.1:8799/mcp --map bsk-map.json
  PASS  T0 tool place_hold: title 'Hold a date', readOnlyHint=False, destructiveHint=True
  PASS  H1 hold: held until 2026-12-08T14:43:15+01:00; second hold refused
  PASS  R3 instrument: lapses 2026-12-15T22:28:15+09:00 before F; falls back to the agreed fee
  PASS  S1 reschedule: F restated 2026-12-27T23:30:00+11:00 -> 2026-12-28T23:30:00+11:00
  ...
41 passed, 0 failed
```

## ChatGPT

The [`chatgpt/`](chatgpt/) directory is a ChatGPT plugin package for the hosted sample-venue server. It follows the current plugin ZIP layout: root `plugin.json`, `mcp.json` with `auth.type` `none`, a skill, square icons, privacy and support URLs, and five positive plus three negative review cases.

```sh
npm run pack:chatgpt          # writes dist/carver-chatgpt-plugin.zip
```

The MCP server advertises explicit `readOnlyHint`, `destructiveHint` and `openWorldHint` on every tool. `show_venues` links to the MCP Apps resource `ui://carver/venues.html`. Tools stay usable in hosts that do not render that view.

Privacy and support pages are served by the Worker. Override `PRIVACY_POLICY_URL`, `SUPPORT_URL`, `WEBSITE_URL` and `TERMS_OF_SERVICE_URL` in [`wrangler.toml`](wrangler.toml). After the OpenAI console shows a domain challenge, set `OPENAI_APPS_CHALLENGE` and redeploy so `/.well-known/openai-apps-challenge` returns that token as plain text.

Walk the screenshot flow at `/demo`: list venues, search dates, quote Lyon, hold a date. Human console steps are in [`SUBMISSION.md`](SUBMISSION.md). This repository does not upload or submit the ZIP.

## Google Connected Apps

The [`google/`](google/) directory holds the proposed Connected Apps listing: name, category, no-sign-in authorization, capabilities, example prompts, and a 512×512 icon. Google allows authorization **No** for a server with no sign-in, so this demo does not implement OAuth.

Register `https://venue-booking-mcp.sascha-ab7.workers.dev/mcp/v1` (or the same path on your deployment). `/mcp` stays available for existing clients. After the console issues a domain token, set `GOOGLE_CONNECTED_APPS_TOKEN` and redeploy. `GET /.well-known/google-connected-apps` then returns HTTP 200 with that token in `verification_tokens` and does not redirect.

A custom domain such as `mcp.meetcarver.com` is optional and is a DNS step for a person, not a change in this repository. Confirm the terms URL before applying. Human console steps are in [`SUBMISSION.md`](SUBMISSION.md). This repository does not apply to the preview or submit the listing.

## Deploy your own

```sh
npx wrangler login
npm run deploy            # wrangler deploy; prints https://venue-booking-mcp.<your-subdomain>.workers.dev
```

`scripts/deploy.sh` does the same with the checks first and one live call after. The Durable Object is SQLite-backed, which Cloudflare's free plan supports.

## MCP Registry

This server is listed in the [official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.saschawitaseck%2Fvenue-booking-mcp/versions/0.4.0) as `io.github.saschawitaseck/venue-booking-mcp`, version 0.4.0 (published 29 Dec 2026). [`server.json`](server.json) now describes version 0.5.0, which has not been published to the registry yet. The registry table below shows the published entry.

| Field        | Value                                                                                  |
| ------------ | -------------------------------------------------------------------------------------- |
| `name`       | `io.github.saschawitaseck/venue-booking-mcp`                                           |
| `version`    | `0.4.0`                                                                                |
| `remotes`    | one `streamable-http` endpoint, `https://venue-booking-mcp.sascha-ab7.workers.dev/mcp` |
| `repository` | `https://github.com/saschawitaseck/venue-booking-mcp`                                  |

The registry name uses the GitHub namespace, so publishing it needs a GitHub login as `saschawitaseck` (`mcp-publisher login github`), or a manual run of the [MCP Registry workflow](.github/workflows/publish-mcp.yml) on `main`, which authenticates through GitHub Actions OpenID Connect. The listing points at the hosted demo only; it has no package entry, because the npm package is Worker source to deploy, not a server that a client starts over stdio. `package.json` carries `"mcpName": "io.github.saschawitaseck/venue-booking-mcp"` all the same.

## Status

Version 0.5.0, a reference demo. No real owner sits behind `pending_owner_approval`, there is no sign-in, and nothing is charged.

## What it is not

- **Sample data, not a live venue calendar.** The four venues are fictional. A hold or request is not a reservation with a real venue.
- **No sign-in, on purpose.** The data is fake and nothing is confirmed, so the demo is open. Anyone can hold a demo date for 15 minutes; the calendar stops at 500 open items. A server with real data needs OAuth 2.1 as the [MCP authorization spec](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) describes, and real owner approval behind `pending_owner_approval`.
- **No payments.** There is no payment, contract or messaging tool. The instruments in the record describe terms; nothing is authorized.
- **Not legal advice.** Withdrawal rules and card authorization windows (as [Stripe documents them](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method)) are simplified for the demo.

## Develop

```sh
npm ci
npm run typecheck && npm run lint && npm test
npm run e2e               # wrangler dev + MCP Inspector CLI + Origin check + 50-client race (+ bsk if installed)
pre-commit run --all-files
```

CI runs the same on every push: pre-commit (Biome, gitleaks, file checks), typecheck, unit tests, and the end-to-end run with booked-services-kit installed.

## About

Made by Sascha Witaseck, who is building [Carver](https://meetcarver.com), the all-in-one platform local businesses run on. Questions and pull requests welcome.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
