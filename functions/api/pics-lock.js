
/**
 * TAS LIVE — PICS DEVICE ACCESS VERIFICATION
 *
 * POST /api/pics-lock
 * Body: { "code": "...", "action": "verify" }
 *
 * A correct code verifies access but DOES NOT change a global lock.
 * The one-use unlock is stored locally by the browser in index.html.
 *
 * Uses the existing TAS_BANS KV binding only for failed-attempt
 * tracking. All keys used here have the "pics:" prefix.
 *
 * functions/api/ban.js is not modified or called.
 */

const RATE_PREFIX = "pics:rl:";
const MAX_FAILS = 5;
const WINDOW_SECONDS = 60;
const MAX_CODE_LENGTH = 128;

const BASE_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...BASE_HEADERS, ...extra },
  });
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);

  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);

  for (let i = 0; i < len; i++) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  }

  return diff === 0;
}

function clientIp(request) {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf) return cf;

  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();

  return "unknown";
}

/* Best-effort KV rate limiting. KV counters are not atomic. */
async function checkRateLimit(env, ip) {
  const raw = await env.TAS_BANS.get(RATE_PREFIX + ip);
  const parsed = Number.parseInt(raw ?? "0", 10);
  const fails = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;

  return {
    allowed: fails < MAX_FAILS,
    fails,
  };
}

async function recordFailure(env, ip, currentFails) {
  const next = currentFails + 1;

  await env.TAS_BANS.put(
    RATE_PREFIX + ip,
    String(next),
    { expirationTtl: WINDOW_SECONDS }
  );

  return next;
}

async function clearFailures(env, ip) {
  await env.TAS_BANS.delete(RATE_PREFIX + ip);
}

async function handlePost(request, env) {
  if (!env.TAS_BANS) {
    return json({ error: "Server not configured" }, 500);
  }

  const secret = env.PICS_TOGGLE_CODE;

  if (typeof secret !== "string" || secret.length === 0) {
    return json({ error: "Server not configured" }, 500);
  }

  const ip = clientIp(request);
  const { allowed, fails } = await checkRateLimit(env, ip);

  if (!allowed) {
    return json(
      {
        error: "Too many incorrect attempts. Try again shortly.",
        limit: MAX_FAILS,
        windowSeconds: WINDOW_SECONDS,
      },
      429,
      { "retry-after": String(WINDOW_SECONDS) }
    );
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request body" }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "Invalid request body" }, 400);
  }

  const { code, action } = body;

  if (
    typeof code !== "string" ||
    code.length === 0 ||
    code.length > MAX_CODE_LENGTH
  ) {
    return json({ error: "Invalid code format" }, 400);
  }

  if (action !== "verify") {
    return json({ error: "Invalid action" }, 400);
  }

  if (!timingSafeEqual(code, secret)) {
    const next = await recordFailure(env, ip, fails);

    return json(
      {
        error: "Incorrect code",
        attemptsRemaining: Math.max(0, MAX_FAILS - next),
        limit: MAX_FAILS,
      },
      401
    );
  }

  await clearFailures(env, ip);

  /*
   * Verification only.
   * No global PICS state is changed here.
   */
  return json({
    ok: true,
    verified: true,
    message: "Code verified successfully.",
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method.toUpperCase();

  if (method === "POST") {
    return handlePost(request, env);
  }

  return json(
    { error: "Method not allowed" },
    405,
    { allow: "POST" }
  );
}
