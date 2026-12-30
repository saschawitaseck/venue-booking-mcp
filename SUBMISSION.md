# Directory submission checklist

Human steps for the ChatGPT plugin directory and Google Connected Apps preview. This repository does not upload a ZIP, apply to a preview, or submit a listing.

Checked against the live docs and this repository on 30 Dec 2026. An earlier Google Connected Apps audit from 11 Dec 2026 is a starting list only: several of its gaps are already closed, and two of its findings are now stale.

## Already true in this repository

- Sample venues are Austin, Lyon, Osaka and Melbourne.
- Git history is unchanged. Older commits may still contain a former venue name.
- Streamable HTTP on `POST /mcp`. `GET /mcp` returns 405, which Google documents as supported.
- `initialize` with protocol `2025-11-25` succeeds on the current hosted demo.
- Every tool sets `readOnlyHint`, `destructiveHint` and `openWorldHint` to an explicit boolean.
- Tool results include JSON text as well as `structuredContent`.
- No sign-in. Google authorization for this demo is **No**. OAuth is out of scope until a real owner server exists.
- `/mcp/v1` is served next to `/mcp`.
- `/.well-known/google-connected-apps` and `/.well-known/openai-apps-challenge` are deployed. The Google route returns an empty token list, and the OpenAI route returns 404, until the console challenge tokens are configured.
- `https://meetcarver.com/terms` and `https://meetcarver.com/privacy` now return HTTP 200. Confirm they are the right listing URLs; do not edit meetcarver.com from this work.

## Before either console

1. Deploy this branch: `npx wrangler login` then `npm run deploy`.
2. Confirm `https://venue-booking-mcp.sascha-ab7.workers.dev/mcp` and `/mcp/v1` answer `tools/list`.
3. Confirm `/privacy`, `/support` and `/demo` load.
4. Optional custom domain, such as `mcp.meetcarver.com`: add the DNS record and Worker route yourself, then set `PUBLIC_BASE_URL` and the listing URLs to that host. This repository does not configure a custom domain.
5. Terms page: confirm `TERMS_OF_SERVICE_URL`. The default is `https://meetcarver.com/terms`. If that page is the wrong notice for this sample-venue listing, publish a dedicated terms page and set the var. Publishing that page is a human step.

## ChatGPT plugin directory

OpenAI now takes a plugin ZIP. The Apps SDK submission URL redirects to that flow.

### Identity and access

- Open the OpenAI Platform Dashboard.
- Complete individual verification for **Sascha Witaseck**, or business verification if the listing should show a company name.
- Use a project with global data residency. EU-residency projects cannot submit MCP plugins.
- You need Apps Management Write (`api.apps.write`) to submit.

### Package

```sh
npm run pack:chatgpt
```

Upload `dist/carver-chatgpt-plugin.zip`. Proposed listing values, already in `chatgpt/plugin.json`:

| Field             | Value                                                      |
| ----------------- | ---------------------------------------------------------- |
| Package name      | `carver`                                                   |
| Version           | `0.5.0`                                                    |
| Display name      | `Carver`                                                   |
| Short description | `Sample venue dates and holds`                             |
| Developer name    | `Sascha Witaseck`                                          |
| Category          | `Travel`                                                   |
| Website           | `https://meetcarver.com`                                   |
| Support           | `https://venue-booking-mcp.sascha-ab7.workers.dev/support` |
| Privacy           | `https://venue-booking-mcp.sascha-ab7.workers.dev/privacy` |
| Terms             | `https://meetcarver.com/terms`                             |
| MCP URL           | `https://venue-booking-mcp.sascha-ab7.workers.dev/mcp`     |
| Auth              | `none`                                                     |
| Commerce          | `false`                                                    |

Starter prompts:

- Which sample venues can host 100 guests on a Saturday in the next two months?
- What would L'Ancienne Imprimerie cost, including the deposit?
- Hold the first open Friday at Lantern Hall and tell me when the hold lapses.

### Domain verification

The portal shows a challenge token. Put that exact token in `OPENAI_APPS_CHALLENGE` in `wrangler.toml` or the dashboard, redeploy, and confirm:

```sh
curl -s https://venue-booking-mcp.sascha-ab7.workers.dev/.well-known/openai-apps-challenge
```

The body must be the token only, as plain text, with HTTP 200 and no redirect.

### Review materials

The ZIP already includes five positive and three negative cases. A person still needs to:

- Record a walkthrough of those cases on `/demo` or in ChatGPT and host the video at an HTTPS URL the reviewers can open.
- Paste that URL as `review.demo_recording_url` or into Review details.
- Run each test case against the deployed server before submitting.
- Complete the policy attestations and submit. Do not submit from this repository.

OpenAI's plugin guidelines say trial or demo plugins are not accepted. This package is honest that the venues are fictional and that nothing is confirmed. If review rejects a sample catalog, the next listing needs a real owner calendar and OAuth, which this demo does not provide.

Annotation notes for the review form, if asked:

- Read tools only fetch sample catalog data.
- Write tools change the demo calendar: a hold takes a date, a cancel releases it, a request occupies it until it lapses. `destructiveHint` is true so the host can ask before each write.
- `openWorldHint` is false: the tools stay inside this sample catalog.

## Google Connected Apps preview

### Access

- Apply for preview from Google Connected Console.
- An account owner or administrator accepts the Connected Apps Terms of Service.
- The submitting account needs **Create and manage Connected Apps**.

### Create the app

Proposed values, also in `google/connected-app.json`:

| Field           | Value                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| Name            | `Carver`                                                                                                  |
| Category        | `Local services & reservations`                                                                           |
| Connection type | `MCP server`                                                                                              |
| Description     | `Check open dates at sample wedding venues, compare hire terms, hold a date, and send a booking request.` |
| Icon            | `google/icon-512.png` (512×512 PNG)                                                                       |
| Website         | `https://meetcarver.com`                                                                                  |
| Privacy         | `https://venue-booking-mcp.sascha-ab7.workers.dev/privacy`                                                |
| Terms           | `https://meetcarver.com/terms`                                                                            |
| MCP endpoint    | `https://venue-booking-mcp.sascha-ab7.workers.dev/mcp/v1`                                                 |
| Authorization   | `No`                                                                                                      |

Category cannot be changed later. Local services & reservations is the closest current category. Its baseline Book journey expects a confirmed reservation; this demo only ever answers pending owner approval. Expect that question in review.

Capabilities:

- Search open dates at sample wedding venues
- Show price ranges with deposit, balance and no-show terms
- Hold a date for 15 minutes
- Send a booking or viewing request that waits for owner approval

Example prompts:

- @Carver which sample venues have a free Saturday in March for 100 guests?
- @Carver hold the first open Friday at the Lyon sample venue and tell me when the hold runs out
- What deposit, balance and no-show terms would the Austin sample venue ask for on Carver?
- @Carver show me what a pending booking request looks like and when it can be final
- Ask Carver for the next open viewing slot at the Osaka sample venue and request it

### Domain verification

Download the console token. Set `GOOGLE_CONNECTED_APPS_TOKEN` to that value, redeploy, and confirm:

```sh
curl -s https://venue-booking-mcp.sascha-ab7.workers.dev/.well-known/google-connected-apps
```

The response must be HTTP 200, no redirect, with the token in `verification_tokens`.

### After verification

- Authorization: **No**.
- Sync tools.
- Add testers with `@gmail.com` accounts, including your own.
- Test in Gemini Developer Mode and with `@Carver`.
- Send for review only after those checks. Do not submit from this repository.

OAuth 2.1, a protected-resource document, and a seeded owner account are for a later real Carver server, not this demo.

## Path to a real listing

This demo is enough to test the consoles. A public Carver listing for real venues would need:

- OAuth 2.1 so each owner signs in and only sees their own calendar.
- A live venue calendar behind the same tools, with real open dates and hire terms.
- Booking and viewing requests that an owner can confirm, not only pending approval that lapses.
- A tool to list that owner's upcoming requests, matching Google's "see my bookings" journey.
- Listing copy that describes real venues and confirmed bookings, plus a seeded review account with no extra sign-in steps.
