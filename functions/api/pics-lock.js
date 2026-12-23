
export async function onRequest({ request, env }) {
  const KEY = "pics:lock:state";

  if (request.method === "GET") {
    const locked = await env.TAS_BANS.get(KEY);

    return Response.json(
      { locked: locked === "locked" },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  if (request.method === "POST") {
    let body;

    try {
      body = await request.json();
    } catch {
      return new Response("Invalid request", { status: 400 });
    }

    if (body.code !== env.PICS_TOGGLE_CODE) {
      return new Response("Incorrect code", { status: 403 });
    }

    if (body.action !== "lock" && body.action !== "unlock") {
      return new Response("Invalid action", { status: 400 });
    }

    await env.TAS_BANS.put(
      KEY,
      body.action === "lock" ? "locked" : "unlocked"
    );

    return Response.json(
      { success: true, locked: body.action === "lock" },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  return new Response("Method not allowed", { status: 405 });
}
