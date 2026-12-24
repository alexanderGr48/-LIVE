// TAS analytics endpoint
export async function onRequestPost({ request, env }) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  const reply = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers });

  try {
    if (!env.IPS_DASH_CODE || !env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT_ID) {
      return reply({ error: "Missing server configuration" }, 500);
    }

    const body = await request.json();

    if (typeof body.code !== "string" || body.code !== env.IPS_DASH_CODE) {
      return reply({ error: "Incorrect code" }, 401);
    }

    const end = new Date();
    const start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);

    const query = `
      query {
        viewer {
          accounts(filter: { accountTag: "${env.CF_ACCOUNT_ID}" }) {
            rumPageloadEventsAdaptiveGroups(
              filter: {
                datetime_geq: "${start.toISOString()}"
                datetime_lt: "${end.toISOString()}"
                siteTag: "f06e0396cf374057b8d29f71b992eb34"
              }
              limit: 100
              orderBy: [count_DESC]
            ) {
              count
              sum {
                visits
              }
              dimensions {
                countryName
              }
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

    const rows =
      result.data?.viewer?.accounts?.[0]
        ?.rumPageloadEventsAdaptiveGroups || [];

    const countries = {};
    let pageViews = 0;
    let visits = 0;

    for (const row of rows) {
      const country = row.dimensions?.countryName || "Unknown";
      countries[country] = (countries[country] || 0) + row.count;
      pageViews += row.count || 0;
      visits += row.sum?.visits || 0;
    }

    return reply({
      period: "Last 7 days",
      pageViews,
      visits,
      countries: Object.entries(countries)
        .map(([country, count]) => ({ country, count }))
        .sort((a, b) => b.count - a.count)
    });
  } catch {
    return reply({ error: "Could not load analytics" }, 500);
  }
}
