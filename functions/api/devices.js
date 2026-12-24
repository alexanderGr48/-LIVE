
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });
}

function validId(id) {
  return typeof id === "string" &&
    /^[a-f0-9-]{32,36}$/i.test(id);
}

function safeJson(value) {
  try {
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function sameSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }

  if (a.length !== b.length) return false;

  let result = 0;

  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return result === 0;
}

async function getBan(env, id) {
  const key = "ban:" + id;
  const raw = await env.TAS_DEVICE_BANS.get(key);
  const ban = safeJson(raw);

  if (!ban) return null;

  if (ban.expiresAt && Date.now() >= ban.expiresAt) {
    await env.TAS_DEVICE_BANS.delete(key);
    return null;
  }

  return ban;
}

async function registerDevice(env, id) {
  const key = "device:" + id;
  const now = Date.now();

  const existing = safeJson(
    await env.TAS_DEVICE_BANS.get(key)
  );

  const device = {
    id,
    firstSeen: existing?.firstSeen || now,
    lastSeen: now,
    visits: (existing?.visits || 0) + 1
  };

  await env.TAS_DEVICE_BANS.put(
    key,
    JSON.stringify(device)
  );

  const ban = await getBan(env, id);

  if (ban) {
    return {
      ok: true,
      banned: true,
      message: ban.message,
      expiresAt: ban.expiresAt,
      permanent: ban.permanent === true
    };
  }

  return {
    ok: true,
    banned: false
  };
}

async function listDevices(env) {
  const devices = [];
  const bans = [];

  let cursor;

  do {
    const result = await env.TAS_DEVICE_BANS.list({
      prefix: "device:",
      limit: 1000,
      ...(cursor ? { cursor } : {})
    });

    for (const item of result.keys) {
      const raw = await env.TAS_DEVICE_BANS.get(item.name);
      const device = safeJson(raw);

      if (device) devices.push(device);
    }

    cursor = result.list_complete ? null : result.cursor;
  } while (cursor && devices.length < 5000);

  cursor = null;

  do {
    const result = await env.TAS_DEVICE_BANS.list({
      prefix: "ban:",
      limit: 1000,
      ...(cursor ? { cursor } : {})
    });

    for (const item of result.keys) {
      const id = item.name.slice(4);
      const ban = await getBan(env, id);

      if (ban) {
        bans.push({
          id,
          message: ban.message,
          createdAt: ban.createdAt,
          expiresAt: ban.expiresAt,
          permanent: ban.permanent === true
        });
      }
    }

    cursor = result.list_complete ? null : result.cursor;
  } while (cursor && bans.length < 5000);

  devices.sort((a, b) => b.lastSeen - a.lastSeen);

  return {
    ok: true,
    devices,
    bans
  };
}

export async function onRequestPost({ request, env }) {
  if (!env.TAS_DEVICE_BANS) {
    return json({
      ok: false,
      error: "Device ban storage is not configured."
    }, 500);
  }

  if (!env.DEV_DASH_CODE) {
    return json({
      ok: false,
      error: "DEV code is not configured."
    }, 500);
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid request." }, 400);
  }

  const action = body?.action;

  // Public browser registration and ban check.
  // Only a random browser ID is accepted.
  if (action === "register") {
    if (!validId(body.id)) {
      return json({ ok: false, error: "Invalid browser ID." }, 400);
    }

    try {
      return json(await registerDevice(env, body.id));
    } catch {
      return json({ ok: false, error: "Registration failed." }, 500);
    }
  }

  // All administrative actions require the DEV secret.
  if (!sameSecret(body.code, env.DEV_DASH_CODE)) {
    return json({ ok: false, error: "Invalid code." }, 401);
  }

  try {
    if (action === "verify") {
      return json({ ok: true, verified: true });
    }

    if (action === "list") {
      return json(await listDevices(env));
    }

    if (action === "ban") {
      const id = body.id;

      if (!validId(id)) {
        return json({ ok: false, error: "Invalid browser ID." }, 400);
      }

      const message = String(body.message || "").trim();

      if (!message || message.length > 500) {
        return json({
          ok: false,
          error: "Enter a message of 1–500 characters."
        }, 400);
      }

      const permanent = body.permanent === true;
      const durationSeconds = Number(body.durationSeconds);

      if (
        !permanent &&
        (!Number.isSafeInteger(durationSeconds) ||
          durationSeconds < 60 ||
          durationSeconds > 31536000)
      ) {
        return json({
          ok: false,
          error: "Choose a duration between 1 minute and 365 days."
        }, 400);
      }

      const now = Date.now();

      const ban = {
        message,
        createdAt: now,
        permanent,
        expiresAt: permanent
          ? null
          : now + durationSeconds * 1000
      };

      const options = permanent
        ? {}
        : { expirationTtl: durationSeconds };

      await env.TAS_DEVICE_BANS.put(
        "ban:" + id,
        JSON.stringify(ban),
        options
      );

      return json({ ok: true, ban });
    }

    if (action === "unban") {
      const id = body.id;

      if (!validId(id)) {
        return json({ ok: false, error: "Invalid browser ID." }, 400);
      }

      await env.TAS_DEVICE_BANS.delete("ban:" + id);

      return json({ ok: true });
    }

    return json({ ok: false, error: "Unknown action." }, 400);

  } catch {
    return json({ ok: false, error: "Server error." }, 500);
  }
}
