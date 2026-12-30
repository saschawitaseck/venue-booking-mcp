// Public HTML pages served by the Worker: home, demo flow, privacy and support.
// Terms stay a configured URL (human step); this Worker does not publish them.

import type { ListingUrls } from "./directory";
import { VERSION } from "./server";

const STYLE = `
  :root { color-scheme: light; --ink:#1c1915; --muted:#5c564c; --paper:#f6f1e7; --card:#fffdf8; --line:#e2d8c6; --accent:#1f4d3a; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 17px/1.5 "Iowan Old Style", Palatino, serif; color: var(--ink); background: var(--paper); }
  header, main, footer { max-width: 760px; margin: 0 auto; padding: 0 20px; }
  header { padding-top: 36px; }
  h1 { font-size: 2rem; margin: 0 0 8px; }
  h2 { font-size: 1.2rem; margin: 28px 0 8px; }
  p, li { color: var(--ink); }
  .muted, footer { color: var(--muted); }
  a { color: var(--accent); }
  nav { display: flex; flex-wrap: wrap; gap: 12px 18px; margin: 18px 0 8px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 16px 18px; margin: 12px 0; }
  button { font: inherit; background: var(--accent); color: #f6f1e7; border: 0; border-radius: 999px; padding: 8px 14px; cursor: pointer; margin: 0 6px 8px 0; }
  .venues { display: grid; gap: 10px; margin-top: 12px; }
  .venues article { border-top: 1px solid var(--line); padding-top: 10px; }
  .venues h2 { margin: 0 0 4px; font-size: 1.05rem; }
  .meta { color: var(--muted); }
  pre { white-space: pre-wrap; background: #efe8da; padding: 12px; border-radius: 10px; overflow: auto; }
  footer { padding: 28px 20px 40px; font-size: 0.92rem; }
`;

function layout(title: string, urls: ListingUrls, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>${STYLE}</style>
</head>
<body>
  <header>
    <p class="muted">Carver · sample venues</p>
    <h1>${title}</h1>
    <nav>
      <a href="/">Home</a>
      <a href="/demo">Demo</a>
      <a href="${urls.privacy}">Privacy</a>
      <a href="${urls.terms}">Terms</a>
      <a href="${urls.support}">Support</a>
      <a href="${urls.website}">meetcarver.com</a>
    </nav>
  </header>
  <main>${body}</main>
  <footer>Carver helps local businesses take inquiries, tours and bookings. This host uses fictional sample venues. Version ${VERSION}.</footer>
</body>
</html>`;
}

export function homePage(urls: ListingUrls): string {
  return layout(
    "Carver venue booking",
    urls,
    `<p>Check open dates at four fictional wedding venues, compare hire terms, hold a date, and send a booking request that stays pending owner approval.</p>
     <div class="card">
       <p><strong>MCP endpoint</strong> (Streamable HTTP, no sign-in)</p>
       <p><code>${urls.base}/mcp</code></p>
       <p class="muted">Google Connected Apps and other versioned clients can use <code>${urls.base}/mcp/v1</code>. Both paths serve the same tools.</p>
     </div>
     <p>Walk the screenshot flow on the <a href="/demo">demo page</a>. Source: <a href="https://github.com/saschawitaseck/venue-booking-mcp">venue-booking-mcp</a>.</p>
     <h2>List the venues from a terminal</h2>
     <pre>curl -s ${urls.base}/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_venues","arguments":{}}}'</pre>
     <p class="muted">The reply is an event stream. Inside it, <code>list_venues</code> returns the four fictional venues.</p>`,
  );
}

export function demoPage(urls: ListingUrls): string {
  return layout(
    "Sample venue demo",
    urls,
    `<p>This page calls the same MCP tools ChatGPT and Gemini use. Use it to capture listing screenshots: venue list, open dates, a quote, then a hold.</p>
     <div class="card">
       <p><button id="venues" type="button">1. List venues</button>
          <button id="dates" type="button">2. Search open dates</button>
          <button id="quote" type="button">3. Quote Lyon</button>
          <button id="hold" type="button">4. Hold a Lyon date</button></p>
       <div id="out" class="venues"><p class="meta">Choose a step.</p></div>
     </div>
     <script>
       const out = document.getElementById("out");
       const money = (amount, currency) => new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: currency === "JPY" ? 0 : 2 }).format(currency === "JPY" ? amount : amount / 100);
       const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
       async function rpc(name, args) {
         const res = await fetch("/mcp", {
           method: "POST",
           headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
           body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: "tools/call", params: { name, arguments: args || {} } })
         });
         const text = await res.text();
         const line = text.split("\\n").find((l) => l.startsWith("data:")) || text;
         const payload = JSON.parse(line.replace(/^data:\\s*/, ""));
         const result = payload.result || payload;
         if (result.isError) throw new Error(result.content?.[0]?.text || "The tool returned an error");
         return result.structuredContent;
       }
       function showVenues(data) {
         out.innerHTML = data.venues.map((v) => "<article><h2>" + esc(v.name) + "</h2><p class=\\"meta\\">" + esc(v.city) + " · up to " + esc(v.capacity) + " guests · " + esc(v.hire_days.join(", ")) + "</p></article>").join("");
       }
       const weekday = (slot) => new Date(slot + "T12:00:00Z").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
       function showDates(data) {
         out.innerHTML = data.offers.map((offer) => "<article><h2>" + esc(offer.name) + "</h2>" + offer.slots.map((s) => "<p class=\\"meta\\">" + esc(weekday(s.slot_id)) + " · " + esc(money(s.price.amount, s.price.currency || offer.currency)) + "</p>").join("") + "</article>").join("");
       }
       document.getElementById("venues").onclick = async () => showVenues(await rpc("list_venues"));
       document.getElementById("dates").onclick = async () => showDates(await rpc("search_open_dates", { limit: 4 }));
       document.getElementById("quote").onclick = async () => {
         const q = await rpc("get_quote_range", { venue_id: "ancienne-imprimerie-lyon" });
         out.innerHTML = "<article><h2>L'Ancienne Imprimerie</h2><p class=\\"meta\\">" + esc(money(q.range.min, q.currency)) + " to " + esc(money(q.range.max, q.currency)) + " · deposit " + esc(q.terms.deposit_percent) + "%</p><p class=\\"meta\\">" + esc(q.terms.balance) + "</p></article>";
       };
       document.getElementById("hold").onclick = async () => {
         const dates = await rpc("search_open_dates", { venue_id: "ancienne-imprimerie-lyon", limit: 1 });
         const slot = dates.offers[0].slots[0];
         const hold = await rpc("create_date_hold", { offer_id: "ancienne-imprimerie-evening", slot_id: slot.slot_id, idempotency_key: crypto.randomUUID() });
         out.innerHTML = "<article><h2>Date held</h2><p class=\\"meta\\">" + esc(weekday(hold.slot_id)) + " · " + esc(hold.status) + "</p><p class=\\"meta\\">Lapses at " + esc(hold.expires_at) + ". Nothing is confirmed.</p></article>";
       };
     </script>`,
  );
}

export function privacyPage(urls: ListingUrls): string {
  return layout(
    "Privacy",
    urls,
    `<p>This notice covers the Carver sample-venue MCP server at <code>${urls.base}</code>, including the ChatGPT and Gemini connections that call it. The Carver website has its own notice at <a href="https://meetcarver.com/privacy">meetcarver.com/privacy</a>.</p>
     <h2>What this server collects</h2>
     <ul>
       <li>Tool arguments needed to answer a request: venue identifiers, dates, guest counts, hold identifiers, booking identifiers and optional idempotency keys.</li>
       <li>Connection data that Cloudflare processes to deliver the HTTPS request, such as IP address, time and requested path, used to serve and protect the endpoint.</li>
       <li>Demo calendar state: holds, booking requests and tour requests for fictional venues. Those records store venue, date and generated identifiers. They do not store a name, email address, phone number or payment card.</li>
     </ul>
     <h2>What this server does not collect</h2>
     <p>No tool asks for a personal name, email, phone number, government identifier, precise location, password or card number. There is no account and no sign-in on this demo host.</p>
     <h2>Why the data is used</h2>
     <p>To list sample venues, return open dates and hire terms, place or release a short hold, and record a booking or tour request that stays pending owner approval. Connection data is used to operate and secure the host.</p>
     <h2>Who receives data</h2>
     <p>Cloudflare hosts this Worker. The AI assistant you chose (for example ChatGPT or Gemini) receives the tool results so it can answer you. Carver does not sell this data and does not use it for advertising.</p>
     <h2>How long it is kept</h2>
     <p>Holds, booking requests and tour requests lapse after 15 minutes. Cancelled-hold markers last one hold lifetime. Idempotency keys are remembered for 24 hours so a retry can be recognised. Cloudflare may keep operational logs according to its own retention.</p>
     <h2>Your controls</h2>
     <p>Do not send personal details in a prompt if you do not want the assistant to pass tool arguments here. You can stop using the plugin or connected app at any time. Ask <a href="mailto:sascha@meetcarver.com">sascha@meetcarver.com</a> about access or deletion of correspondence you send us. Demo calendar records expire on their own.</p>
     <h2>Contact</h2>
     <p>Questions: <a href="${urls.support}">${urls.support}</a> or <a href="mailto:sascha@meetcarver.com">sascha@meetcarver.com</a>.</p>`,
  );
}

export function supportPage(urls: ListingUrls): string {
  return layout(
    "Support",
    urls,
    `<p>Help with the Carver sample-venue tools in ChatGPT, Gemini or another MCP client.</p>
     <div class="card">
       <p>Email <a href="mailto:support@meetcarver.com">support@meetcarver.com</a> or <a href="mailto:sascha@meetcarver.com">sascha@meetcarver.com</a>.</p>
       <p>Product site: <a href="${urls.website}">${urls.website}</a></p>
       <p>Source and issues: <a href="https://github.com/saschawitaseck/venue-booking-mcp/issues">github.com/saschawitaseck/venue-booking-mcp/issues</a></p>
     </div>
     <h2>What to include</h2>
     <p>The assistant you used, the prompt, the tool name if you have it, and the approximate time. Do not send payment-card numbers or government identifiers.</p>
     <h2>What this host can do</h2>
     <p>List four fictional venues, search open dates, quote hire terms, hold a date for 15 minutes, and send a booking or tour request that stays pending. It cannot confirm a real venue or take payment.</p>`,
  );
}

export function htmlResponse(html: string): Response {
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
