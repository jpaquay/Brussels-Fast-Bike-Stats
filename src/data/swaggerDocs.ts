export const openApiSpec = {
  openapi: "3.0.0",
  info: {
    title: "Brussels Mobility Bike Counts & BBBC Platform API",
    version: "2.0.0",
    description: "Official Open Data API & Gemini AI platform for Brussels bicycle counting sensors. Connects to Brussels Mobility Open Data API (https://data.mobility.brussels/bike/api/counts/), GCS historical caching bucket, Open-Meteo live weather, and Google Cloud Run backend."
  },
  servers: [
    { url: "/", description: "Current Platform Server (Firebase CDN & Cloud Run Proxy - CORS Enabled)" },
    { url: "https://data.mobility.brussels/bike/api/counts/", description: "Direct Official Brussels Mobility API (CORS Restricted)" }
  ],
  paths: {
    "/bike/api/counts/": {
      get: {
        summary: "Brussels Mobility Open Data: Bicycle Counts API",
        description: "Official Brussels Mobility endpoint for livestream counts, device GeoJSON locations, historical 15-minute interval datasets, and time gaps.",
        parameters: [
          {
            name: "request",
            in: "query",
            required: true,
            schema: { type: "string", enum: ["live", "devices", "history", "time_gaps"], example: "live" },
            description: "Request type: 'live' (livestream counts), 'devices' (GeoJSON device locations), 'history' (15-min historical counts), or 'time_gaps' (UTC timestamps array)."
          },
          {
            name: "featureID",
            in: "query",
            required: false,
            schema: { type: "string", example: "CB1101" },
            description: "Mandatory device identifier when request=history (e.g. CB1101, CB1142, CB2105, CAT17)."
          },
          {
            name: "startDate",
            in: "query",
            required: false,
            schema: { type: "string", example: "20260701" },
            description: "Start Date formatted as YYYYMMDD for historical query (Min date: 20181205)."
          },
          {
            name: "endDate",
            in: "query",
            required: false,
            schema: { type: "string", example: "20260728" },
            description: "End Date formatted as YYYYMMDD for historical query."
          },
          {
            name: "outputFormat",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["json", "csv"], default: "json" },
            description: "Output format: 'json' (default) or 'csv' (available for devices, history, and time_gaps)."
          }
        ],
        responses: {
          "200": {
            description: "Successful response based on requested type",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    data: {
                      type: "object",
                      description: "Dictionary of counter counts keyed by device ID"
                    },
                    time_gaps: {
                      type: "array",
                      items: { type: "string" },
                      description: "UTC timestamps array for historical counts"
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/bike-data": {
      get: {
        summary: "Platform Proxy: Real-time Livestream Bicycle Counts",
        description: "Returns the latest livestream count with number of bikers passed last hour, day, and year for all 18 Brussels sensor devices.",
        responses: {
          "200": {
            description: "Live count dictionary keyed by device ID (e.g. CB1101, CB1142)",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    data: {
                      type: "object",
                      additionalProperties: {
                        type: "object",
                        properties: {
                          day_cnt: { type: "integer", example: 4890 },
                          hour_cnt: { type: "integer", example: 540 },
                          year_cnt: { type: "integer", example: 1245000 },
                          cnt_time: { type: "string", example: "2026-07-28T16:15:00+02:00" }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/bike-devices": {
      get: {
        summary: "Platform Proxy: GeoJSON FeatureCollection of Counter Stations",
        description: "Returns GeoJSON list of device names, GPS coordinates, road names (road_en, road_fr, cp_road), and descriptions for all 18 counter stations.",
        responses: {
          "200": {
            description: "GeoJSON FeatureCollection of bike counter stations"
          }
        }
      }
    },
    "/api/bike-history-query": {
      get: {
        summary: "Platform Proxy: Query Historical 15-Minute Interval Bicycle Counts",
        description: "High-speed cached endpoint querying 8-year historical bike counts from the configured GCS history bucket (GCS_HISTORY_BUCKET) and local container disk storage.",
        parameters: [
          {
            name: "featureID",
            in: "query",
            required: true,
            schema: { type: "string", example: "CB1101" },
            description: "Device ID / Station Name (e.g. CB1101, CB1142, CB2105, CAT17)"
          },
          {
            name: "startDate",
            in: "query",
            required: true,
            schema: { type: "string", example: "20260701" },
            description: "Start Date formatted as YYYYMMDD (Min: 20181205)"
          },
          {
            name: "endDate",
            in: "query",
            required: true,
            schema: { type: "string", example: "20260728" },
            description: "End Date formatted as YYYYMMDD"
          }
        ],
        responses: {
          "200": {
            description: "Historical 15-minute interval count object with time_gaps"
          }
        }
      }
    },
    "/api/weather": {
      get: {
        summary: "Live Brussels Weather & Gemini Cycling Impact Analysis",
        description: "Fetches live weather from Open-Meteo for Brussels (lat: 50.8503, lng: 4.3517) and enriches it with temperature impact metrics.",
        responses: {
          "200": {
            description: "Live Brussels weather object with temperature, wind speed, humidity, condition badge, and volume impact percentage.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    city: { type: "string", example: "Brussels, Belgium" },
                    temperature: { type: "number", example: 30.8 },
                    apparentTemperature: { type: "number", example: 30.0 },
                    humidity: { type: "integer", example: 28 },
                    windSpeed: { type: "number", example: 5.4 },
                    rain: { type: "number", example: 0.0 },
                    cloudCover: { type: "integer", example: 39 },
                    isDay: { type: "boolean", example: true },
                    condition: { type: "string", example: "Hot & Clear Sky" },
                    impactPct: { type: "string", example: "+32%" },
                    updatedAt: { type: "string", example: "2026-07-28T16:00" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/chat": {
      post: {
        summary: "Gracq AI Assistant (Gemini Flash)",
        description: "Conversational AI co-pilot powered by Gemini Flash with low thinking mode.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  messages: { type: "array", items: { type: "object" } },
                  thinking: { type: "boolean", example: false }
                }
              }
            }
          }
        },
        responses: {
          "200": {
            description: "AI model text response"
          }
        }
      }
    },
    "/api/maps-chat": {
      post: {
        summary: "Google Maps Grounded Location AI Query",
        description: "Gemini Flash query with Google Maps Grounding tools enabled for location and bike repair shop searches.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  prompt: { type: "string", example: "Where is the closest bike repair shop near Grand Place?" }
                }
              }
            }
          }
        },
        responses: {
          "200": {
            description: "Grounding text response with cited Google Maps URLs"
          }
        }
      }
    },
    "/api/stats-analysis": {
      post: {
        summary: "Low-Latency Bicycle Statistical Analysis",
        description: "Generates concise data insights on traffic trends using Gemini Flash.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  dataContext: { type: "object" }
                }
              }
            }
          }
        },
        responses: {
          "200": {
            description: "Brief statistical summary text"
          }
        }
      }
    },
    "/api/admin/backfill": {
      post: {
        summary: "Admin Trigger: 8-Year Historical Backfill to GCS",
        description: "Triggers background download and sync of 2018-2026 15-minute interval datasets to the configured GCS history bucket (GCS_HISTORY_BUCKET). Requires X-Admin-Token header.",
        parameters: [
          {
            name: "X-Admin-Token",
            in: "header",
            required: true,
            schema: { type: "string" },
            description: "Administrative shared secret matching ADMIN_API_TOKEN"
          }
        ],
        responses: {
          "202": {
            description: "Backfill process initiation status"
          },
          "401": {
            description: "Unauthorized — missing or invalid X-Admin-Token"
          },
          "409": {
            description: "Conflict — backfill already in progress"
          }
        }
      }
    }
  },
  externalDocs: {
    description: "Official Brussels Mobility Open Data Portal",
    url: "https://data.mobility.brussels/bike/api/counts/"
  }
};

export function renderSwaggerHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Brussels Big Bike Counter - Swagger API Documentation</title>
  <link rel="icon" type="image/png" href="/favicon.png" />
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui.css" />
  <style>
    html { box-sizing: border-box; overflow-y: scroll; }
    *, *:before, *:after { box-sizing: inherit; }
    body { margin: 0; background: #ffffff; color: #0f172a; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .top-header { background: #f1f5f9; border-bottom: 1px solid #e2e8f0; padding: 16px 32px; display: flex; justify-content: space-between; align-items: center; }
    .top-header h1 { margin: 0; font-size: 18px; font-weight: 800; color: #059669; display: flex; align-items: center; gap: 10px; }
    .top-header a { color: #2563eb; text-decoration: none; font-weight: bold; font-size: 12px; padding: 6px 14px; background: #dbeafe; border-radius: 9999px; border: 1px solid #bfdbfe; }
    .swagger-ui .topbar { display: none; }
    .swagger-ui { max-width: 1200px; margin: 0 auto; padding: 20px; }
    .swagger-ui .info .title { color: #0284c7; }
    .swagger-ui .scheme-container { background: #f8fafc; box-shadow: none; border-radius: 12px; border: 1px solid #e2e8f0; }
    .swagger-ui .opblock { border-radius: 12px; box-shadow: 0 2px 4px rgba(0,0,0,0.05); }
  </style>
</head>
<body>
  <div class="top-header">
    <h1><img src="/images/fire_bike_logo.png" style="width:30px;height:30px;border-radius:50%;" /> Brussels Big Bike Counter — API & User Guide (/docs)</h1>
    <a href="/">← Return to Dashboard</a>
  </div>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-bundle.js"></script>
  <script src="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-standalone-preset.js"></script>
  <script src="/api-docs/swagger-init.js"></script>
</body>
</html>`;
}

export function renderSwaggerInitJs(): string {
  return `window.addEventListener("load", function () {
  SwaggerUIBundle({
    url: "/api-docs/openapi.json",
    dom_id: "#swagger-ui",
    deepLinking: true,
    presets: [
      SwaggerUIBundle.presets.apis,
      SwaggerUIStandalonePreset
    ],
    plugins: [
      SwaggerUIBundle.plugins.DownloadUrl
    ],
    layout: "StandaloneLayout"
  });
});
`;
}
