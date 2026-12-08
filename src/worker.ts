// Cloudflare Worker entry. One Durable Object owns the demo calendar. Each write
// checks and changes the calendar in one synchronous step inside it, so two
// clients can never hold the same date. No auth: the data is fake and nothing
// is confirmed.
import { DurableObject } from "cloudflare:workers";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { guard } from "./guard";
import { buildServer, VERSION } from "./server";
import { Calendar, emptyState, type State } from "./store";

export interface Env {
  CALENDAR: DurableObjectNamespace<DemoCalendar>;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version",
};

const HOME = `venue-booking-mcp ${VERSION}

A reference MCP server for booking event venues. Fake venues, fake dates.
Nothing here is real, nothing is confirmed, nothing is charged.

MCP endpoint (Streamable HTTP): /mcp
Source and docs: https://github.com/saschawitaseck/venue-booking-mcp
`;

export class DemoCalendar extends DurableObject<Env> {
  private calendar!: Calendar;
  private handler!: ReturnType<typeof createMcpHandler>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const state = (await ctx.storage.get<State>("state")) ?? emptyState();
      this.calendar = new Calendar(state);
      this.handler = createMcpHandler(() => buildServer(this.calendar, () => this.save()));
    });
  }

  private async save() {
    await this.ctx.storage.put("state", this.calendar.state);
  }

  async fetch(request: Request): Promise<Response> {
    return this.handler.fetch(request);
  }
}

function withCors(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/mcp") {
      const rejected = guard(request);
      if (rejected) return withCors(rejected);
      const stub = env.CALENDAR.get(env.CALENDAR.idFromName("demo"));
      return withCors(await stub.fetch(request));
    }
    if (url.pathname === "/" && request.method === "GET")
      return new Response(HOME, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
    return new Response("Not found. The MCP endpoint is /mcp.\n", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
