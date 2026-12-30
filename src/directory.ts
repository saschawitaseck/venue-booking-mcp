// Public listing URLs and domain-verification tokens for the ChatGPT plugin
// directory and Google Connected Apps. Override any URL in wrangler.toml [vars]
// or with `wrangler secret` / dashboard vars. Challenge tokens stay empty until
// a console issues them; the well-known routes then return 404.

export interface DirectoryEnv {
  PUBLIC_BASE_URL?: string;
  WEBSITE_URL?: string;
  PRIVACY_POLICY_URL?: string;
  SUPPORT_URL?: string;
  TERMS_OF_SERVICE_URL?: string;
  OPENAI_APPS_CHALLENGE?: string;
  GOOGLE_CONNECTED_APPS_TOKEN?: string;
}

export interface ListingUrls {
  base: string;
  website: string;
  privacy: string;
  support: string;
  terms: string;
}

const DEFAULT_WEBSITE = "https://meetcarver.com";
// Terms stay a human-published URL. Default to the live Carver terms page;
// override TERMS_OF_SERVICE_URL after a dedicated page is published.
const DEFAULT_TERMS = "https://meetcarver.com/terms";

export function listingUrls(env: DirectoryEnv, requestUrl: string): ListingUrls {
  const request = new URL(requestUrl);
  const local = request.hostname === "localhost" || request.hostname === "127.0.0.1";
  const base = local ? request.origin : trimSlash(env.PUBLIC_BASE_URL || request.origin);
  return {
    base,
    website: env.WEBSITE_URL || DEFAULT_WEBSITE,
    privacy: local ? `${base}/privacy` : env.PRIVACY_POLICY_URL || `${base}/privacy`,
    support: local ? `${base}/support` : env.SUPPORT_URL || `${base}/support`,
    terms: env.TERMS_OF_SERVICE_URL || DEFAULT_TERMS,
  };
}

export function openaiChallenge(env: DirectoryEnv): string | undefined {
  const token = env.OPENAI_APPS_CHALLENGE?.trim();
  return token ? token : undefined;
}

export function googleVerificationTokens(env: DirectoryEnv): string[] {
  const raw = env.GOOGLE_CONNECTED_APPS_TOKEN?.trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

function trimSlash(url: string): string {
  return url.endsWith("/") ? url.slice(0, -1) : url;
}
