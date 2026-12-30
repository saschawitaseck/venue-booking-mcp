// MCP Apps widget for ChatGPT and other hosts that render ui:// resources.
// Self-contained HTML: no external scripts, fonts or network calls.

export const WIDGET_URI = "ui://carver/venues.html";
export const WIDGET_MIME = "text/html;profile=mcp-app";

export const WIDGET_CSP = {
  connectDomains: [] as string[],
  resourceDomains: [] as string[],
};

export function widgetHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Carver sample venues</title>
  <style>
    :root { color-scheme: light dark; --ink: #1c1915; --muted: #5c564c; --paper: #f6f1e7; --card: #fffdf8; --line: #e2d8c6; --accent: #1f4d3a; }
    @media (prefers-color-scheme: dark) {
      :root { --ink: #f3eee4; --muted: #c2b8a8; --paper: #1a1814; --card: #24211c; --line: #3a342c; --accent: #d7c39a; }
    }
    * { box-sizing: border-box; }
    body { margin: 0; font: 15px/1.45 "Iowan Old Style", "Palatino Linotype", Palatino, serif; color: var(--ink); background: var(--paper); }
    main { padding: 14px 14px 18px; }
    h1 { margin: 0 0 4px; font-size: 1.15rem; font-weight: 650; }
    p.lead { margin: 0 0 12px; color: var(--muted); font-size: 0.92rem; }
    .grid { display: grid; gap: 10px; }
    article { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 12px 13px; }
    h2 { margin: 0 0 2px; font-size: 1.02rem; }
    .meta { color: var(--muted); font-size: 0.88rem; }
    ul { margin: 8px 0 0; padding: 0; list-style: none; }
    li { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; border-top: 1px solid var(--line); font-variant-numeric: tabular-nums; }
    .note { margin-top: 12px; color: var(--muted); font-size: 0.85rem; }
    .empty { color: var(--muted); }
  </style>
</head>
<body>
  <main>
    <h1>Carver sample venues</h1>
    <p class="lead">Fictional venues for trying dates, rates and holds. Nothing is confirmed or charged.</p>
    <div id="root" class="grid"><p class="empty">Waiting for venue results…</p></div>
    <p class="note">Amounts are shown in the venue’s currency. A hold or request stays pending owner approval and lapses after 15 minutes.</p>
  </main>
  <script>
    const root = document.getElementById("root");
    const money = (amount, currency) => {
      try {
        return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: currency === "JPY" ? 0 : 2 }).format(currency === "JPY" ? amount : amount / 100);
      } catch {
        return amount + " " + currency;
      }
    };
    const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    function render(data) {
      if (!data || typeof data !== "object") {
        root.innerHTML = '<p class="empty">No venue results to show.</p>';
        return;
      }
      if (Array.isArray(data.venues)) {
        root.innerHTML = data.venues.map((v) => (
          "<article><h2>" + esc(v.name) + "</h2><div class=\\"meta\\">" + esc(v.city) + " · up to " + esc(v.capacity) + " guests · " + esc((v.hire_days || []).join(", ")) + "</div></article>"
        )).join("") || '<p class="empty">No venues returned.</p>';
        return;
      }
      if (Array.isArray(data.offers)) {
        root.innerHTML = data.offers.map((offer) => {
          const slots = (offer.slots || []).map((s) => "<li><span>" + esc(s.slot_id) + "</span><span>" + esc(money(s.price.amount, s.price.currency || offer.currency)) + "</span></li>").join("");
          return "<article><h2>" + esc(offer.name) + "</h2><div class=\\"meta\\">" + esc(offer.venue_id) + "</div><ul>" + (slots || "<li><span>No open dates in this range</span></li>") + "</ul></article>";
        }).join("") || '<p class="empty">No open dates returned.</p>';
        return;
      }
      if (data.range && data.currency) {
        root.innerHTML = "<article><h2>Quote range</h2><div class=\\"meta\\">" + esc(data.venue_id) + "</div><ul><li><span>Lowest</span><span>" + esc(money(data.range.min, data.currency)) + "</span></li><li><span>Highest</span><span>" + esc(money(data.range.max, data.currency)) + "</span></li><li><span>Deposit</span><span>" + esc(data.terms && data.terms.deposit_percent) + "%</span></li></ul></article>";
        return;
      }
      root.innerHTML = '<p class="empty">No venue results to show.</p>';
    }
    function fromMessage(message) {
      if (!message || message.jsonrpc !== "2.0") return;
      if (message.method === "ui/notifications/tool-result") {
        const params = message.params || {};
        render(params.structuredContent || params.result?.structuredContent);
      }
    }
    window.addEventListener("message", (event) => {
      if (event.source !== window.parent) return;
      fromMessage(event.data);
    }, { passive: true });
    window.parent.postMessage({ jsonrpc: "2.0", method: "ui/initialize", params: {} }, "*");
    const openai = window.openai;
    if (openai && openai.toolOutput) render(openai.toolOutput.structuredContent || openai.toolOutput);
  </script>
</body>
</html>`;
}
