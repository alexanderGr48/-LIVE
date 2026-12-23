const LOCK_KEY = "pics:lock:state";
const RATE_PREFIX = "pics:rl:";
const MAX_FAILS = 5;
const WINDOW_SECONDS = 60;
const MAX_CODE_LENGTH = 128;

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff"
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...HEADERS, ...extra }
  });
}

function timingSafeEqual(a, b) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);

  for (let i = 0; i < len; i++) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  }

  return diff === 0;
}

function clientIp(request) {
  return request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    "unknown";
}

async function handleGet(env) {
  if (!env.TAS_BANS) {
    return json({ error: "Server not configured" }, 500);
  }

  const value = await env.TAS_BANS.get(LOCK_KEY);
  return json({ locked: value === "locked" });
}

async function handlePost(request, env) {
  if (!env.TAS_BANS || typeof env.PICS_TOGGLE_CODE !== "string" ||
      !env.PICS_TOGGLE_CODE) {
    return json({ error: "Server not configured" }, 500);
  }

  const rateKey = RATE_PREFIX + clientIp(request);
  const rawCount = await env.TAS_BANS.get(rateKey);
  const count = Math.max(0, Number.parseInt(rawCount || "0", 10) || 0);

  if (count >= MAX_FAILS) {
    return json({ error: "Too many attempts. Try again shortly." }, 429, {
      "retry-after": String(WINDOW_SECONDS)
    });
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

  if (typeof code !== "string" || !code.length ||
      code.length > MAX_CODE_LENGTH) {
    return json({ error: "Invalid code format" }, 400);
  }

  if (action !== "lock" && action !== "unlock") {
    return json({ error: "Invalid action" }, 400);
  }

  if (!timingSafeEqual(code, env.PICS_TOGGLE_CODE)) {
    await env.TAS_BANS.put(rateKey, String(count + 1), {
      expirationTtl: WINDOW_SECONDS
    });

    return json({
      error: "Incorrect code",
      attemptsRemaining: Math.max(0, MAX_FAILS - count - 1)
    }, 401);
  }

  await env.TAS_BANS.delete(rateKey);

  const locked = action === "lock";

  await env.TAS_BANS.put(LOCK_KEY, locked ? "locked" : "unlocked");

  return json({
    ok: true,
    locked,
    message: locked
      ? "PICS Successfully Locked!"
      : "PICS Successfully Unlocked!"
  });
}

export async function onRequest({ request, env }) {
  const method = request.method.toUpperCase();

  if (method === "GET" || method === "HEAD") {
    return handleGet(env);
  }

  if (method === "POST") {
    return handlePost(request, env);
  }

  return json({ error: "Method not allowed" }, 405, {
    allow: "GET, POST"
  });
}
