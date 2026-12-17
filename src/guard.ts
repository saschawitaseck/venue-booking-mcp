// Origin and Host checks in front of /mcp (MCP Streamable HTTP transport:
// servers must validate Origin to stop DNS rebinding).
//
// On localhost (wrangler dev) the check is strict: only localhost Host and
// Origin headers pass, so a web page can't reach your local server through a
// rebound DNS name. On a public deployment the demo is meant to be reachable
// from browser-based MCP clients too, so any well-formed http(s) Origin passes
// and malformed or opaque ("null") ones are refused. Clients that send no
// Origin (server-side MCP clients, CLIs) always pass.
import {
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  originValidationResponse,
} from "@modelcontextprotocol/server";

export function guard(request: Request): Response | undefined {
  const host = new URL(request.url).hostname;
  const local = localhostAllowedHostnames().includes(host.startsWith("[") ? host : host.toLowerCase());
  if (local) {
    return (
      hostHeaderValidationResponse(request, localhostAllowedHostnames()) ??
      originValidationResponse(request, localhostAllowedOrigins())
    );
  }
  const origin = request.headers.get("Origin");
  if (origin === null) return undefined;
  let ok = false;
  try {
    const u = new URL(origin);
    ok = (u.protocol === "https:" || u.protocol === "http:") && u.origin === origin;
  } catch {
    ok = false;
  }
  return ok
    ? undefined
    : Response.json(
        { jsonrpc: "2.0", error: { code: -32000, message: `Origin ${origin} is not allowed` }, id: null },
        { status: 403 },
      );
}
