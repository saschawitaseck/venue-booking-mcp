// The MCP surface: four read tools, then five write tools. Every write ends in
// "pending_owner_approval" or a cancelled hold; nothing confirms or charges.
import { McpServer, type ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import { type Calendar, DemoError } from "./store";

export const VERSION = "0.2.0";

// Anthropic's connector checklist asks for readOnlyHint: true on reads and
// destructiveHint: true on any tool that modifies data, so clients can ask the
// user before every write. All five write tools carry it.
const READ: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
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
    { name: "venue-booking-mcp", title: "Venue booking (fake demo)", version: VERSION },
    {
      instructions:
        "Four fake venues (Austin, Berlin, Osaka, Melbourne). Read tools change nothing. Write tools only hold dates and " +
        "send requests that stay pending owner approval; nothing is confirmed or charged. Amounts are in the " +
        "currency's minor unit (cents; whole yen for JPY).",
    },
  );

  const write = <T extends Record<string, unknown>>(fn: () => T) =>
    (async () => {
      const result = run(fn);
      if (!("isError" in result)) await afterWrite();
      return result;
    })();

  // ---------------------------------------------------------------- read

  server.registerTool(
    "list_venues",
    {
      title: "List venues",
      description: "List the demo venues with city, time zone, currency, capacity and hire days.",
      inputSchema: z.object({}),
      annotations: READ,
    },
    async () => run(() => cal.listVenues()),
  );

  server.registerTool(
    "search_open_dates",
    {
      title: "Search open dates",
      description:
        "Open hire dates per venue, with start, end and day rate. All filters optional; dates are local to the venue.",
      inputSchema: z.object({
        venue_id: z.string().optional(),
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
        "Lowest and highest day rate for a venue's open dates, plus deposit, balance, no-show and withdrawal terms.",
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
      description: "Open viewing slots at one venue in the next six weeks.",
      inputSchema: z.object({ venue_id: z.string(), limit: z.number().int().min(1).max(20).optional() }),
      annotations: READ,
    },
    async (a) => run(() => cal.listTours(a)),
  );

  // ---------------------------------------------------------------- write

  server.registerTool(
    "create_date_hold",
    {
      title: "Hold a date",
      description:
        "Hold one open date for 15 minutes so no one else can take it. No payment. A second hold on the same date is refused.",
      inputSchema: z.object({
        offer_id: z.string(),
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
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async (a) => write(() => cal.createDateHold(a)),
  );

  server.registerTool(
    "cancel_date_hold",
    {
      title: "Cancel a date hold",
      description: "Release a hold you made. Repeating the call returns the same result.",
      inputSchema: z.object({ hold_id: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (a) => write(() => cal.cancelDateHold(a)),
  );

  server.registerTool(
    "request_booking",
    {
      title: "Request booking",
      description:
        "Ask the owner to confirm a held date. Returns the proposed booking record, pending owner approval. Nothing is charged.",
      inputSchema: z.object({ hold_id: z.string() }),
      outputSchema: bookingRecord,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async (a) => write(() => cal.requestBooking(a)),
  );

  server.registerTool(
    "request_reschedule",
    {
      title: "Request reschedule",
      description:
        "Move a pending booking request to another open date. Same booking_id, new version, final_not_before restated.",
      inputSchema: z.object({ booking_id: z.string(), slot_id: date }),
      outputSchema: bookingRecord,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async (a) => write(() => cal.requestReschedule(a)),
  );

  server.registerTool(
    "request_tour",
    {
      title: "Request a tour",
      description:
        "Ask the owner for a viewing in an open tour slot. Pending owner approval. Takes no contact details.",
      inputSchema: z.object({
        venue_id: z.string(),
        tour_slot_id: z.string().describe("a tour_slot_id from list_tours"),
        party_size: z.number().int().min(1).max(10).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async (a) => write(() => cal.requestTour(a)),
  );

  return server;
}
