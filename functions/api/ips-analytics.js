
export async function onRequestPost({ request, env }) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  const reply = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers });

  try {
    if (
      !env.IPS_DASH_CODE ||
      !env.CF_ANALYTICS_TOKEN ||
      !env.CF_ACCOUNT_ID
    ) {
      return reply({ error: "Service unavailable" }, 500);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return reply({ error: "Invalid request" }, 400);
    }

    if (
      typeof body.code !== "string" ||
      body.code !== env.IPS_DASH_CODE
    ) {
      return reply({ error: "Code not accepted" }, 401);
    }

    // Only accept a normal Cloudflare account ID.
    if (!/^[a-f0-9]{32}$/i.test(env.CF_ACCOUNT_ID)) {
      return reply({ error: "Service unavailable" }, 500);
    }

    const end = new Date();
    const start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);

    const account = env.CF_ACCOUNT_ID;
    const siteTag = "f06e0396cf374057b8d29f71b992eb34";

    const startISO = start.toISOString();
    const endISO = end.toISOString();

    const filter = `
      filter: {
        datetime_geq: "${startISO}"
        datetime_lt: "${endISO}"
        siteTag: "${siteTag}"
      }
    `;

    const query = `
      query {
        viewer {
          accounts(filter: { accountTag: "${account}" }) {

            countries: rumPageloadEventsAdaptiveGroups(
              ${filter}
              limit: 50
              orderBy: [count_DESC]
            ) {
              count
              sum { visits }
              dimensions { countryName }
            }

            devices: rumPageloadEventsAdaptiveGroups(
              ${filter}
              limit: 20
              orderBy: [count_DESC]
            ) {
              count
              dimensions { deviceType }
            }

            browsers: rumPageloadEventsAdaptiveGroups(
              ${filter}
              limit: 20
              orderBy: [count_DESC]
            ) {
              count
              dimensions { userAgentBrowser }
            }

            systems: rumPageloadEventsAdaptiveGroups(
              ${filter}
              limit: 20
              orderBy: [count_DESC]
            ) {
              count
              dimensions { userAgentOs }
            }

            pages: rumPageloadEventsAdaptiveGroups(
              ${filter}
              limit: 30
              orderBy: [count_DESC]
            ) {
              count
              dimensions { requestPath }
            }

            referrers: rumPageloadEventsAdaptiveGroups(
              ${filter}
              limit: 30
              orderBy: [count_DESC]
            ) {
              count
              dimensions { refererHost }
            }

            daily: rumPageloadEventsAdaptiveGroups(
              ${filter}
              limit: 100
            ) {
              count
              sum { visits }
              dimensions { date }
            }
          }
        }
      }
    `;

    const response = await fetch(
      "https://api.cloudflare.com/client/v4/graphql",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${env.CF_ANALYTICS_TOKEN}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ query })
      }
    );

    const result = await response.json();

    if (!response.ok || result.errors?.length) {
      return reply({ error: "Analytics request failed" }, 502);
    }

    const accountData = result.data?.viewer?.accounts?.[0];

    if (!accountData) {
      return reply({ error: "Analytics data unavailable" }, 502);
    }

    const rows = (name) =>
      Array.isArray(accountData[name]) ? accountData[name] : [];

    const total = (items) =>
      items.reduce((sum, item) => sum + (Number(item.count) || 0), 0);

    const cleanBreakdown = (items, field, fallback = "Unknown") =>
      items
        .map(item => ({
          name: item.dimensions?.[field] || fallback,
          count: Number(item.count) || 0
        }))
        .sort((a, b) => b.count - a.count);

    const countries = rows("countries");
    const daily = rows("daily")
      .map(item => ({
        date: item.dimensions?.date || "",
        pageViews: Number(item.count) || 0,
        visits: Number(item.sum?.visits) || 0
      }))
      .filter(item => item.date)
      .sort((a, b) => a.date.localeCompare(b.date));

    return reply({
      period: "Last 7 days",

      pageViews: total(countries),

      visits: countries.reduce(
        (sum, item) => sum + (Number(item.sum?.visits) || 0),
        0
      ),

      countries: cleanBreakdown(
        countries,
        "countryName"
      ),

      devices: cleanBreakdown(
        rows("devices"),
        "deviceType"
      ),

      browsers: cleanBreakdown(
        rows("browsers"),
        "userAgentBrowser"
      ),

      operatingSystems: cleanBreakdown(
        rows("systems"),
        "userAgentOs"
      ),

      pages: cleanBreakdown(
        rows("pages"),
        "requestPath",
        "Unknown page"
      ),

      referrers: cleanBreakdown(
        rows("referrers"),
        "refererHost",
        "Direct / Unknown"
      ),

      daily
    });

  } catch {
    return reply({ error: "Could not load analytics" }, 500);
  }
}
