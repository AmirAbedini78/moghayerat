/**
 * Cloudflare Worker: outbound AI relay for moghayerat.bcsrp.ir
 *
 * Keeps the public site on the existing subdomain. PHP on cPanel calls this
 * Worker; the Worker fetches Groq / Gemini / xAI from Cloudflare's network.
 * Provider keys stay in the PHP request and are never stored here.
 *
 * Deploy:
 *   1. Create a Worker and paste this module.
 *   2. Set secret RELAY_SECRET (24+ chars) to the same value as relay_secret
 *      in accounting-private/config.php or admin-local.php.
 *   3. Put the Worker HTTPS URL in relay_url.
 *
 * Orange-clouding the website alone does not change the cPanel outbound IP.
 */
const ALLOWED = new Set(["api.groq.com", "generativelanguage.googleapis.com", "api.x.ai"]);
const MAX_BODY = 524288;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function authorized(request, env) {
  const secret = env.RELAY_SECRET || "";
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!secret || secret.length < 24 || token.length !== secret.length) return false;
  let diff = 0;
  for (let i = 0; i < secret.length; i++) diff |= token.charCodeAt(i) ^ secret.charCodeAt(i);
  return diff === 0;
}

function allowedHeaders(list) {
  const headers = new Headers();
  if (!Array.isArray(list) || list.length > 8) return null;
  for (const raw of list) {
    if (typeof raw !== "string" || raw.length > 600 || /[\r\n]/.test(raw)) return null;
    const cut = raw.indexOf(":");
    if (cut < 1) return null;
    const name = raw.slice(0, cut).trim().toLowerCase();
    const value = raw.slice(cut + 1).trim();
    if (!["authorization", "x-goog-api-key", "content-type"].includes(name)) return null;
    headers.set(name, value);
  }
  return headers;
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    if (!authorized(request, env)) return json({ error: "relay_forbidden" }, 401);
    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ error: "invalid_transport_response" }, 400);
    }
    const target = typeof payload?.url === "string" ? new URL(payload.url) : null;
    if (!target || target.protocol !== "https:" || !ALLOWED.has(target.hostname) || (target.port && target.port !== "443") || target.username) {
      return json({ error: "target_not_allowed" }, 400);
    }
    const method = payload.method === "POST" ? "POST" : payload.method === "GET" ? "GET" : "";
    if (!method) return json({ error: "method_not_allowed" }, 400);
    const headers = allowedHeaders(payload.headers || []);
    if (!headers) return json({ error: "header_not_allowed" }, 400);
    const body = typeof payload.body === "string" ? payload.body : "";
    if (body.length > 24000) return json({ error: "request_too_large" }, 413);
    const upstream = await fetch(target.toString(), {
      method,
      headers,
      body: method === "POST" ? body : undefined,
      redirect: "manual",
    });
    const text = await upstream.text();
    if (text.length > MAX_BODY) return json({ error: "response_too_large" }, 502);
    return json({ http_code: upstream.status, body: text });
  },
};
