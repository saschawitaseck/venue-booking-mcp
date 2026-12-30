import { describe, expect, it } from "vitest";
import mcp from "../chatgpt/mcp.json";
import plugin from "../chatgpt/plugin.json";
import google from "../google/connected-app.json";
import { googleVerificationTokens, listingUrls, openaiChallenge } from "../src/directory";
import { demoPage, homePage, privacyPage, supportPage } from "../src/pages";
import { widgetHtml } from "../src/widget";

const urls = listingUrls({}, "https://venue-booking-mcp.sascha-ab7.workers.dev/privacy");

describe("listing config", () => {
  it("builds privacy and support URLs from the public base and keeps terms configurable", () => {
    expect(urls.privacy).toBe("https://venue-booking-mcp.sascha-ab7.workers.dev/privacy");
    expect(urls.support).toBe("https://venue-booking-mcp.sascha-ab7.workers.dev/support");
    expect(urls.terms).toBe("https://meetcarver.com/terms");
    expect(urls.website).toBe("https://meetcarver.com");
    const local = listingUrls(
      { PUBLIC_BASE_URL: "https://venue-booking-mcp.sascha-ab7.workers.dev" },
      "http://127.0.0.1:8787/demo",
    );
    expect(local.privacy).toBe("http://127.0.0.1:8787/privacy");
    expect(local.support).toBe("http://127.0.0.1:8787/support");
    const custom = listingUrls(
      {
        PUBLIC_BASE_URL: "https://mcp.example.test",
        PRIVACY_POLICY_URL: "https://mcp.example.test/privacy",
        SUPPORT_URL: "https://mcp.example.test/support",
        TERMS_OF_SERVICE_URL: "https://example.test/terms",
      },
      "https://ignored.example/mcp",
    );
    expect(custom.privacy).toBe("https://mcp.example.test/privacy");
    expect(custom.terms).toBe("https://example.test/terms");
  });

  it("reads verification tokens from config and ignores blanks", () => {
    expect(openaiChallenge({})).toBeUndefined();
    expect(openaiChallenge({ OPENAI_APPS_CHALLENGE: "  tok_openai  " })).toBe("tok_openai");
    expect(googleVerificationTokens({})).toEqual([]);
    expect(googleVerificationTokens({ GOOGLE_CONNECTED_APPS_TOKEN: "aaa, bbb" })).toEqual(["aaa", "bbb"]);
  });
});

describe("public pages", () => {
  it("covers the privacy topics the directories ask for", () => {
    const html = privacyPage(urls);
    for (const phrase of [
      "What this server collects",
      "Why the data is used",
      "Who receives data",
      "How long it is kept",
      "Your controls",
    ])
      expect(html).toContain(phrase);
  });

  it("gives a screenshot flow and support contacts", () => {
    expect(homePage(urls)).toContain("/mcp/v1");
    expect(homePage(urls)).toContain('"name":"list_venues"');
    expect(demoPage(urls)).toContain("List venues");
    expect(demoPage(urls)).toContain("Search open dates");
    expect(supportPage(urls)).toContain("support@meetcarver.com");
  });
});

describe("venue widget", () => {
  it("is self-contained HTML with no external script or fetch", () => {
    const html = widgetHtml();
    expect(html).toContain("ui/notifications/tool-result");
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/https?:\/\//);
  });
});

describe("ChatGPT plugin package", () => {
  const listing = plugin.extensions["com.openai"].interface;

  it("meets the directory field limits", () => {
    expect(plugin.name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(listing.displayName.length).toBeLessThanOrEqual(30);
    expect(listing.shortDescription.length).toBeLessThanOrEqual(30);
    expect(listing.longDescription.length).toBeLessThanOrEqual(4000);
    expect(listing.developerName.length).toBeLessThanOrEqual(80);
    expect(listing.defaultPrompt).toHaveLength(3);
    for (const prompt of listing.defaultPrompt) {
      expect(prompt.length).toBeLessThanOrEqual(128);
      expect(prompt).not.toMatch(/@/);
    }
    for (const url of [listing.websiteURL, listing.supportURL, listing.privacyPolicyURL, listing.termsOfServiceURL])
      expect(url.startsWith("https://")).toBe(true);
  });

  it("declares a no-auth remote MCP server and five plus three review cases", () => {
    expect(mcp.mcpServers.carver.extensions["com.openai"].auth.type).toBe("none");
    expect(mcp.mcpServers.carver.url).toBe("https://venue-booking-mcp.sascha-ab7.workers.dev/mcp");
    const cases = plugin.extensions["com.openai"].review.test_cases;
    expect(cases.positive).toHaveLength(5);
    expect(cases.negative).toHaveLength(3);
  });
});

describe("Google connected app listing", () => {
  it("proposes the no-auth demo values the console asks for", () => {
    expect(google.authorization).toBe("No");
    expect(google.category).toBe("Local services & reservations");
    expect(google.mcpEndpoint.endsWith("/mcp/v1")).toBe(true);
    expect(google.capabilities.length).toBeGreaterThanOrEqual(3);
    expect(google.examplePrompts.length).toBeGreaterThanOrEqual(3);
    expect(google.examplePrompts.filter((p) => p.startsWith("@Carver")).length).toBeGreaterThanOrEqual(2);
    expect(google.examplePrompts.some((p) => p.includes("Carver") && !p.startsWith("@Carver"))).toBe(true);
    for (const line of [...google.capabilities, ...google.examplePrompts]) expect(line).not.toMatch(/^\d/);
    expect(google.description.split(/\s+/).length).toBeLessThan(30);
  });
});
