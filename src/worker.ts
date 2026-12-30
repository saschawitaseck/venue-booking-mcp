// Cloudflare Worker entry. One Durable Object owns the demo calendar. Each write
// checks and changes the calendar in one synchronous step inside it, so two
// clients can never hold the same date. No auth: the data is fake and nothing
// is confirmed.
import { DurableObject } from "cloudflare:workers";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { type DirectoryEnv, googleVerificationTokens, listingUrls, openaiChallenge } from "./directory";
import { guard } from "./guard";
import { demoPage, homePage, htmlResponse, privacyPage, supportPage } from "./pages";
import { buildServer } from "./server";
import { Calendar, emptyState, type State } from "./store";

export interface Env extends DirectoryEnv {
  CALENDAR: DurableObjectNamespace<DemoCalendar>;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version",
};

const MCP_PATHS = new Set(["/mcp", "/mcp/v1"]);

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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function mcpRequest(request: Request, pathname: string): Promise<Request> {
  if (pathname === "/mcp") return request;
  const url = new URL(request.url);
  url.pathname = "/mcp";
  return new Request(url, request);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === "/.well-known/google-connected-apps") {
      if (request.method !== "GET" && request.method !== "HEAD")
        return new Response("Method not allowed\n", { status: 405 });
      return json({ verification_tokens: googleVerificationTokens(env) });
    }

    if (url.pathname === "/.well-known/openai-apps-challenge") {
      if (request.method !== "GET" && request.method !== "HEAD")
        return new Response("Method not allowed\n", { status: 405 });
      const token = openaiChallenge(env);
      if (!token) return new Response("Challenge token is not configured.\n", { status: 404 });
      return new Response(token, {
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    if (url.pathname === "/favicon.ico") return new Response(null, { status: 204 });

    if (MCP_PATHS.has(url.pathname)) {
      const rejected = guard(request);
      if (rejected) return withCors(rejected);
      const stub = env.CALENDAR.get(env.CALENDAR.idFromName("demo"));
      return withCors(await stub.fetch(await mcpRequest(request, url.pathname)));
    }

    if (request.method === "GET") {
      const urls = listingUrls(env, request.url);
      if (url.pathname === "/") return htmlResponse(homePage(urls));
      if (url.pathname === "/demo") return htmlResponse(demoPage(urls));
      if (url.pathname === "/privacy") return htmlResponse(privacyPage(urls));
      if (url.pathname === "/support") return htmlResponse(supportPage(urls));
    }

    return new Response("Not found. The MCP endpoints are /mcp and /mcp/v1.\n", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
