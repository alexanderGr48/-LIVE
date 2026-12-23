export async function onRequest({ request, env }) {
  const KEY = "pics:lock:state";
  const headers = { "Cache-Control": "no-store" };

  if (request.method === "GET") {
    const locked = await env.TAS_BANS.get(KEY);
    return Response.json(
      { locked: locked === "locked" },
      { headers }
    );
  }

  if (request.method !== "POST") {
    return Response.json(
      { ok: false, error: "Method not allowed." },
      { status: 405, headers }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { ok: false, error: "Invalid request." },
      { status: 400, headers }
    );
  }

  if (!env.PICS_TOGGLE_CODE) {
    return Response.json(
      { ok: false, error: "PICS access code is not configured on the server." },
      { status: 500, headers }
    );
  }

  if (body.action === "verify") {
    if (typeof body.code !== "string" || body.code !== env.PICS_TOGGLE_CODE) {
      return Response.json(
        { ok: false, error: "Incorrect code. Try again." },
        { status: 401, headers }
      );
    }

    return Response.json(
      { ok: true, verified: true },
      { headers }
    );
  }

  if (body.code !== env.PICS_TOGGLE_CODE) {
    return Response.json(
      { ok: false, error: "Incorrect code." },
      { status: 403, headers }
    );
  }

  if (body.action !== "lock" && body.action !== "unlock") {
    return Response.json(
      { ok: false, error: "Invalid action." },
      { status: 400, headers }
    );
  }

  await env.TAS_BANS.put(
    KEY,
    body.action === "lock" ? "locked" : "unlocked"
  );

  return Response.json(
    { success: true, locked: body.action === "lock" },
    { headers }
  );
}
