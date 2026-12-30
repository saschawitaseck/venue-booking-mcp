// The MCP surface: read tools, then write tools. Every write ends in
// "pending_owner_approval" or a cancelled hold; nothing confirms or charges.
import { McpServer, type ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import { type Calendar, DemoError } from "./store";
import { WIDGET_CSP, WIDGET_MIME, WIDGET_URI, widgetHtml } from "./widget";

export const VERSION = "0.5.0";

// MCP clients can use readOnlyHint: true on reads and
// destructiveHint: true on any tool that modifies data, so clients can ask the
// user before every write. All five write tools carry it.
const READ: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const WRITE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const money = z.object({ amount: z.number().int(), currency: z.string().length(3) });
const instant = z.string().describe("RFC 3339 instant with UTC offset");

const bookingRecord = z.object({
  booking_id: z.string(),
  version: z.number().int(),
  offer_id: z.string(),
  venue_id: z.string(),
  slot_id: date,
  status: z.literal("pending_owner_approval"),
  approval: z.object({ status: z.literal("pending_owner_approval"), respond_by: instant, note: z.string() }),
  concluded_at: instant,
  restated_at: instant.nullable(),
  price: money,
  timing: z.object({
    starts_at: instant,
    arrival_window: z.object({ opens_before: z.string(), closes_after: z.string() }),
    contest_window: z.string(),
    tz: z.string().describe("IANA time zone of the venue; contest-window days are calendar days in it"),
  }),
  withdrawal: z.object({
    rule: z.string(),
    jurisdiction: z.string(),
    tz: z.string(),
    deadline: instant.nullable(),
    basis: z.string(),
  }),
  payment: z.object({
    schedules: z.array(z.object({ kind: z.enum(["deposit", "balance"]), amount: z.number().int(), due_at: instant })),
    instrument: z
      .object({ type: z.string(), amount: z.number().int(), authorized_at: instant, expires_at: instant })
      .nullable(),
    on_instrument_lapse: z.union([z.object({ renew: z.string() }), z.object({ fallback: z.string() })]).nullable(),
  }),
  no_show: z.object({ fee: money, grace_period: z.string(), attendance_recorded_by: z.string() }),
  final_not_before: instant.describe("F: the earliest instant this booking can be final"),
});

const venueList = z.object({
  venues: z.array(
    z.object({
      venue_id: z.string(),
      offer_id: z.string(),
      name: z.string(),
      website: z.string(),
      city: z.string(),
      country: z.string(),
      tz: z.string(),
      currency: z.string(),
      capacity: z.number().int(),
      hire_days: z.array(z.string()),
      hire_starts_local: z.string(),
      hire_length: z.string(),
    }),
  ),
  note: z.string(),
});

function ok<T extends Record<string, unknown>>(value: T) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }], structuredContent: value };
}

function run<T extends Record<string, unknown>>(fn: () => T) {
  try {
    return ok(fn());
  } catch (e) {
    if (e instanceof DemoError) return { content: [{ type: "text" as const, text: e.message }], isError: true };
    throw e;
  }
}

/**
 * Build one MCP server over a calendar. `afterWrite` runs after every write
 * tool, so the Worker can persist the state.
 */
export function buildServer(cal: Calendar, afterWrite: () => Promise<void> = async () => {}): McpServer {
  const server = new McpServer(
    { name: "venue-booking-mcp", title: "Carver", version: VERSION },
    {
      instructions:
        "Carver sample venues for wedding and event hire: four fictional venues in Austin, Lyon, Osaka and Melbourne. " +
        "Use this server to check open dates, compare hire terms, hold a date, and send a booking or viewing request. " +
        "Nothing is confirmed or charged. Amounts are in the currency's minor unit (cents; whole yen for JPY).",
    },
  );

  const write = <T extends Record<string, unknown>>(fn: () => T) =>
    (async () => {
      const result = run(fn);
      if (!("isError" in result)) await afterWrite();
      return result;
    })();

  server.registerResource(
    "carver-venues",
    WIDGET_URI,
    {
      title: "Carver sample venues",
      description: "Cards for sample venues, open dates and quote ranges.",
      mimeType: WIDGET_MIME,
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: WIDGET_MIME,
          text: widgetHtml(),
          _meta: {
            ui: {
              prefersBorder: true,
              csp: WIDGET_CSP,
              domain: "https://venue-booking-mcp.sascha-ab7.workers.dev",
            },
            "openai/widgetDescription": "Sample venue cards with cities, capacities, open dates and day rates.",
            "openai/ui": { availableDisplayModes: ["inline"] },
          },
        },
      ],
    }),
  );

  // ---------------------------------------------------------------- read

  server.registerTool(
    "list_venues",
    {
      title: "List venues",
      description:
        "List the four fictional sample venues with city, time zone, currency, capacity and hire days. Changes nothing.",
      inputSchema: z.object({}),
      outputSchema: venueList,
      annotations: READ,
    },
    async () => run(() => cal.listVenues()),
  );

  server.registerTool(
    "search_open_dates",
    {
      title: "Search open dates",
      description:
        "Open hire dates per venue, with start, end and day rate. Dates are YYYY-MM-DD in the venue's zone. venue_id comes from list_venues. All filters optional.",
      inputSchema: z.object({
        venue_id: z.string().optional().describe("venue_id from list_venues"),
        from: date.optional().describe("first date, YYYY-MM-DD"),
        to: date.optional().describe("last date, YYYY-MM-DD"),
        guests: z.number().int().positive().optional().describe("skip venues smaller than this"),
        limit: z.number().int().min(1).max(50).optional().describe("dates per venue, default 8"),
      }),
      annotations: READ,
    },
    async (a) => run(() => cal.searchOpenDates(a)),
  );

  server.registerTool(
    "get_quote_range",
    {
      title: "Get quote range",
      description:
        "Lowest and highest day rate for a venue's open dates, plus deposit, balance, no-show and withdrawal terms. Pass venue_id from list_venues or offer_id from that list.",
      inputSchema: z.object({
        venue_id: z.string().optional(),
        offer_id: z.string().optional(),
        from: date.optional(),
        to: date.optional(),
      }),
      annotations: READ,
    },
    async (a) => run(() => cal.getQuoteRange(a)),
  );

  server.registerTool(
    "list_tours",
    {
      title: "List tour slots",
      description: "Open viewing slots at one venue in the next six weeks. venue_id comes from list_venues.",
      inputSchema: z.object({
        venue_id: z.string().describe("venue_id from list_venues"),
        limit: z.number().int().min(1).max(20).optional(),
      }),
      annotations: READ,
    },
    async (a) => run(() => cal.listTours(a)),
  );

  server.registerTool(
    "get_booking_request",
    {
      title: "Get booking request",
      description:
        "Return a pending booking request by booking_id from request_booking. Read-only. Unknown or lapsed ids are refused.",
      inputSchema: z.object({ booking_id: z.string().describe("booking_id from request_booking") }),
      outputSchema: bookingRecord,
      annotations: READ,
    },
    async (a) => run(() => cal.getBookingRequest(a)),
  );

  server.registerTool(
    "show_venues",
    {
      title: "Show venues",
      description:
        "Show sample venues or one venue's open dates as cards. Optional venue_id from list_venues. Read-only. Use list_venues or search_open_dates when no card view is needed.",
      inputSchema: z.object({
        venue_id: z.string().optional().describe("venue_id from list_venues; omit to show every sample venue"),
        from: date.optional(),
        to: date.optional(),
        guests: z.number().int().positive().optional(),
      }),
      annotations: READ,
      _meta: {
        ui: { resourceUri: WIDGET_URI },
        "openai/outputTemplate": WIDGET_URI,
      },
    },
    async (a) =>
      run(() => {
        if (a.venue_id) {
          const dates = cal.searchOpenDates({ venue_id: a.venue_id, from: a.from, to: a.to, guests: a.guests });
          return { view: "dates", ...dates };
        }
        return { view: "venues", ...cal.listVenues() };
      }),
  );

  // ---------------------------------------------------------------- write

  server.registerTool(
    "create_date_hold",
    {
      title: "Hold a date",
      description:
        "Hold one open date for 15 minutes so no one else can take it. offer_id and slot_id come from search_open_dates. No payment. A second hold on the same date is refused.",
      inputSchema: z.object({
        offer_id: z.string().describe("offer_id from list_venues or search_open_dates"),
        slot_id: date.describe("a slot_id from search_open_dates"),
        idempotency_key: z
          .string()
          .min(16)
          .max(128)
          .optional()
          .describe(
            "A new random value, such as a UUID, per date you mean to hold. Send it again on a retry to get the same hold back.",
          ),
      }),
      annotations: WRITE,
    },
    async (a) => write(() => cal.createDateHold(a)),
  );

  server.registerTool(
    "cancel_date_hold",
    {
      title: "Cancel a date hold",
      description:
        "Release a hold you made. hold_id comes from create_date_hold. Repeating the call returns the same result.",
      inputSchema: z.object({ hold_id: z.string().describe("hold_id from create_date_hold") }),
      annotations: { ...WRITE, idempotentHint: true },
    },
    async (a) => write(() => cal.cancelDateHold(a)),
  );

  server.registerTool(
    "request_booking",
    {
      title: "Request booking",
      description:
        "Ask the owner to confirm a held date. hold_id comes from create_date_hold. Returns the proposed booking record, pending owner approval. Nothing is charged.",
      inputSchema: z.object({ hold_id: z.string().describe("hold_id from create_date_hold") }),
      outputSchema: bookingRecord,
      annotations: WRITE,
    },
    async (a) => write(() => cal.requestBooking(a)),
  );

  server.registerTool(
    "request_reschedule",
    {
      title: "Request reschedule",
      description:
        "Move a pending booking request to another open date. booking_id comes from request_booking; slot_id from search_open_dates. Same booking_id, new version, final_not_before restated.",
      inputSchema: z.object({
        booking_id: z.string().describe("booking_id from request_booking"),
        slot_id: date.describe("a slot_id from search_open_dates"),
      }),
      outputSchema: bookingRecord,
      annotations: WRITE,
    },
    async (a) => write(() => cal.requestReschedule(a)),
  );

  server.registerTool(
    "request_tour",
    {
      title: "Request a tour",
      description:
        "Ask the owner for a viewing in an open tour slot. venue_id from list_venues; tour_slot_id from list_tours. Pending owner approval. Takes no contact details.",
      inputSchema: z.object({
        venue_id: z.string().describe("venue_id from list_venues"),
        tour_slot_id: z.string().describe("a tour_slot_id from list_tours"),
        party_size: z.number().int().min(1).max(10).optional(),
      }),
      annotations: WRITE,
    },
    async (a) => write(() => cal.requestTour(a)),
  );

  return server;
}
