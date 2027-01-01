function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    const nested = (value as Record<string, unknown>)[key];
    if (nested && typeof nested === 'object' && !Object.isFrozen(nested)) {
      deepFreeze(nested);
    }
  }
  return value;
}

export const openApiSpec = deepFreeze({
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
            required: false,
            schema: { type: "string", default: "CB1101", example: "CB1101" },
            description: "Device ID / Station Name (e.g. CB1101, CB1142, CB2105, CAT17). Defaults to CB1101 when omitted."
          },
          {
            name: "startDate",
            in: "query",
            required: false,
            schema: { type: "string", example: "20260701" },
            description: "Start Date formatted as YYYYMMDD (Min: 20181205). Defaults and clamps server-side when omitted."
          },
          {
            name: "endDate",
            in: "query",
            required: false,
            schema: { type: "string", example: "20260728" },
            description: "End Date formatted as YYYYMMDD. Defaults and clamps server-side when omitted."
          }
        ],
        responses: {
          "200": {
            description: "Historical 15-minute interval count object with time_gaps"
          },
          "400": {
            description: "Bad request — invalid featureID or malformed YYYYMMDD date parameter"
          },
          "500": {
            description: "Counter history query temporarily unavailable"
          }
        }
      }
    },
    "/api/weather": {
      get: {
        summary: "Live Brussels Weather, Rideability Score & 24h Cycling Forecast",
        description: "Fetches live and 24-hour hourly forecast weather from Open-Meteo for Brussels (lat: 50.8503, lng: 4.3517) with a 10-minute SWR cache and deterministic fallback. Computes the Brussels Rideability Score (0-100), rating tier, Best 2-Hour Ride Window Today, and actionable cyclist gear tips.",
        responses: {
          "200": {
            description: "Enhanced Brussels weather report with Rideability Score, Best 2-Hour Ride Window, 24h hourly forecast, and cyclist gear tips.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    city: { type: "string", example: "Brussels, Belgium" },
                    temperature: { type: "number", example: 21.4 },
                    apparentTemperature: { type: "number", example: 20.8 },
                    humidity: { type: "integer", example: 48 },
                    windSpeed: { type: "number", example: 11.2 },
                    windGusts: { type: "number", example: 19.5 },
                    rain: { type: "number", example: 0.0 },
                    precipitation: { type: "number", example: 0.0 },
                    cloudCover: { type: "integer", example: 25 },
                    weatherCode: { type: "integer", example: 1 },
                    isDay: { type: "boolean", example: true },
                    condition: { type: "string", example: "Sunny & Excellent" },
                    impactPct: { type: "string", example: "+24%" },
                    rideabilityScore: { type: "integer", minimum: 0, maximum: 100, example: 92 },
                    rideabilityTier: { type: "string", enum: ["Optimal", "Good", "Breezy/Damp", "Challenging"], example: "Optimal" },
                    bestRideWindow: {
                      type: "object",
                      nullable: true,
                      properties: {
                        startTime: { type: "string", example: "2026-07-28T15:00" },
                        endTime: { type: "string", example: "2026-07-28T17:00" },
                        startLabel: { type: "string", example: "15:00" },
                        endLabel: { type: "string", example: "17:00" },
                        score: { type: "integer", example: 94 },
                        tier: { type: "string", enum: ["Optimal", "Good", "Breezy/Damp", "Challenging"], example: "Optimal" },
                        avgTemperature: { type: "number", example: 22.1 },
                        maxPrecipitationProbability: { type: "integer", example: 5 },
                        maxWindGusts: { type: "number", example: 16.0 },
                        summary: { type: "string", example: "15:00–17:00 (Optimal, 94/100, 22.1°C, 5% rain chance, gusts 16 km/h)" }
                      }
                    },
                    gearTips: {
                      type: "array",
                      items: { type: "string" },
                      example: ["Optimal Brussels cycling kit — standard commuter gear and sunglasses are ideal for today's ride."]
                    },
                    hourly: {
                      type: "array",
                      description: "Upcoming 24-hour Brussels forecast points with per-hour rideability scores",
                      items: {
                        type: "object",
                        properties: {
                          time: { type: "string", example: "2026-07-28T16:00" },
                          temperature: { type: "number", example: 22.0 },
                          precipitationProbability: { type: "integer", example: 10 },
                          precipitation: { type: "number", example: 0.0 },
                          windSpeed: { type: "number", example: 11.0 },
                          windGusts: { type: "number", example: 18.0 },
                          weatherCode: { type: "integer", example: 1 },
                          isDay: { type: "boolean", example: true },
                          rideabilityScore: { type: "integer", example: 91 },
                          rideabilityTier: { type: "string", enum: ["Optimal", "Good", "Breezy/Damp", "Challenging"] }
                        }
                      }
                    },
                    updatedAt: { type: "string", example: "2026-07-28T16:00" },
                    source: { type: "string", enum: ["live", "cache", "stale-cache", "fallback"], example: "live" },
                    stale: { type: "boolean", example: false }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/aggregated-stats": {
      get: {
        summary: "Reconciled Multi-Year (2019–2026) Aggregated Brussels Bike Statistics",
        description: "Returns 6-hour Stale-While-Revalidate (SWR) reconciled monthly and annual Brussels bicycle counts (2019–2025 actuals + 2026 YTD & full-year run-rate) anchored to live sensor totals and daily GCS snapshots.",
        responses: {
          "200": {
            description: "Reconciled multi-year monthly and annual cycling volume series",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    schemaVersion: { type: "string", example: "v2-verified-2026" },
                    source: { type: "string", enum: ["memory", "disk", "gcs", "live", "synthetic", "reconciled"] },
                    fetchedAt: { type: "string" },
                    freshness: { type: "object" },
                    ytdTotal: { type: "integer" },
                    projectedFullYear: { type: "integer", example: 13510000 },
                    yoyGrowthPct: { type: "string" },
                    dottedScatterData: { type: "array", items: { type: "object" } },
                    perYearTotals: { type: "array", items: { type: "object" } },
                    topRecordDays: { type: "array", items: { type: "object" } },
                    dayOfWeekAverage: { type: "array", items: { type: "object" } }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/healthz": {
      get: {
        summary: "Platform Health, Cache & FinOps Quota Status",
        description: "Returns service liveness, uptime, telemetry/weather cache warmth, and FinOps daily LLM budget utilization. Exposes zero secrets or credentials.",
        responses: {
          "200": {
            description: "Healthy platform telemetry and FinOps quota status",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", example: "ok" },
                    service: { type: "string", example: "brussels-fast-bike-stats" },
                    uptimeSeconds: { type: "integer", example: 1420 },
                    timestamp: { type: "string", example: "2026-07-28T16:00:00.000Z" },
                    caches: { type: "object" },
                    finops: {
                      type: "object",
                      properties: {
                        globalDailyUsed: { type: "integer", example: 12 },
                        globalDailyLimit: { type: "integer", example: 350 },
                        globalDailyRemaining: { type: "integer", example: 338 },
                        globalDailyResetAt: { type: "string" },
                        perIpDailyLimit: { type: "integer", example: 30 },
                        perIpBurstPerMin: { type: "integer", example: 6 },
                        trackedIps: { type: "integer", example: 4 }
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
    "/api/corridors": {
      get: {
        summary: "Live Brussels Cycling Corridor Rollup",
        description: "Aggregates live Brussels Mobility bicycle counters into major regional cycling corridors (Petite Ceinture, Canal Axis, Avenue Louise & South, EU Quarter & East, North & Laeken, West & Anderlecht) with automatic stale-cache and baseline fallback.",
        responses: {
          "200": {
            description: "Regional totals and sorted corridor rollups",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    updatedAt: { type: "string" },
                    source: { type: "string", enum: ["live", "cache", "stale-cache", "fallback"] },
                    stale: { type: "boolean" },
                    regionalTotals: {
                      type: "object",
                      properties: {
                        dayCount: { type: "integer" },
                        hourCount: { type: "integer" },
                        yearCount: { type: "integer" },
                        activeStations: { type: "integer" }
                      }
                    },
                    corridors: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          id: { type: "string", example: "petite-ceinture" },
                          name: { type: "string", example: "Petite Ceinture / Inner Ring" },
                          description: { type: "string" },
                          activeStations: { type: "integer" },
                          totalStations: { type: "integer" },
                          totalDayCount: { type: "integer" },
                          totalHourCount: { type: "integer" },
                          totalYearCount: { type: "integer" },
                          shareOfRegionPct: { type: "number" },
                          stations: { type: "array", items: { type: "object" } }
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
    "/api/export.csv": {
      get: {
        summary: "Open-Data Live Bicycle Counters CSV Export",
        description: "Rate-limited RFC-4180 CSV download of live Brussels bicycle counter telemetry with spreadsheet formula-injection neutralization (escapes leading =, +, -, @).",
        responses: {
          "200": {
            description: "RFC-4180 CSV attachment containing live counter metrics",
            content: {
              "text/csv": {
                schema: { type: "string" }
              }
            }
          },
          "429": {
            description: "Rate limit exceeded"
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
                  lang: { type: "string", enum: ["en", "fr", "nl"], example: "en" },
                  thinking: { type: "boolean", example: false }
                }
              }
            }
          }
        },
        responses: {
          "200": {
            description: "AI model text response",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    text: { type: "string" },
                    cached: { type: "boolean" },
                    throttled: { type: "boolean" }
                  }
                }
              }
            }
          },
          "400": { description: "Bad request — at least one non-empty message is required" },
          "429": { description: "Rate limit or daily compute quota reached" },
          "500": { description: "Gracq AI service temporarily unavailable" }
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
                  prompt: { type: "string", example: "Where is the closest bike repair shop near Grand Place?" },
                  lang: { type: "string", enum: ["en", "fr", "nl"], example: "en" }
                }
              }
            }
          }
        },
        responses: {
          "200": {
            description: "Grounding text response with cited Google Maps URLs",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    text: { type: "string" },
                    urls: { type: "array", items: { type: "string" } },
                    cached: { type: "boolean" },
                    throttled: { type: "boolean" }
                  }
                }
              }
            }
          },
          "400": { description: "Bad request — prompt is required" },
          "429": { description: "Rate limit or daily compute quota reached" },
          "500": { description: "Maps grounding service temporarily unavailable" }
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
                  dataContext: {
                    type: "object",
                    description: "Structured counter metrics object (non-empty string payloads are also accepted)."
                  },
                  lang: { type: "string", enum: ["en", "fr", "nl"], example: "en" }
                }
              }
            }
          }
        },
        responses: {
          "200": {
            description: "Brief statistical summary text",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    text: { type: "string" },
                    cached: { type: "boolean" },
                    throttled: { type: "boolean" }
                  }
                }
              }
            }
          },
          "400": { description: "Bad request — dataContext is required or invalid" },
          "429": { description: "Rate limit or daily compute quota reached" },
          "500": { description: "Statistics analysis service temporarily unavailable" }
        }
      }
    },
    "/api/bike-history": {
      get: {
        summary: "Platform Proxy: Historical Bike Summary",
        description: "Returns cached historical summary overview of Brussels bicycle counts.",
        responses: {
          "200": {
            description: "Cached historical summary object",
            content: {
              "application/json": {
                schema: { type: "object" }
              }
            }
          }
        }
      }
    },
    "/api/image": {
      post: {
        summary: "Platform AI Image Generator (Gemini Flash)",
        description: "Generates bicycle and mobility illustrations using Gemini AI with strict per-IP daily caps and FinOps budgeting.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  prompt: { type: "string", example: "Bicycle counter totem on Petite Ceinture" },
                  aspectRatio: { type: "string", enum: ["1:1", "3:4", "4:3", "9:16", "16:9"], example: "1:1" }
                }
              }
            }
          }
        },
        responses: {
          "200": {
            description: "Generated image data URL (or throttled notice message)",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    imageUrl: { type: "string" },
                    cached: { type: "boolean" },
                    text: { type: "string" },
                    throttled: { type: "boolean" }
                  }
                }
              }
            }
          },
          "400": { description: "Bad request - prompt is required" },
          "429": { description: "Rate limit or daily compute quota reached" },
          "500": { description: "Image generation service temporarily unavailable" },
          "502": { description: "Image generation service did not return an image" }
        }
      }
    },
    "/api/voice-config": {
      get: {
        summary: "Live Voice WebRTC/WebSocket Configuration",
        description: "Returns the configured WebSocket URL for real-time live voice sessions.",
        responses: {
          "200": {
            description: "WebSocket connection configuration",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    wsUrl: { type: "string", example: "wss://live.netdev.be/live" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/admin/backfill": {
      get: {
        summary: "Admin Backfill Method Check (Method Not Allowed)",
        description: "Returns 405 Method Not Allowed instructing clients to use POST /api/admin/backfill with X-Admin-Token.",
        responses: {
          "405": {
            description: "Method Not Allowed - directs to POST /api/admin/backfill",
            headers: {
              Allow: {
                description: "Allowed HTTP method for this endpoint",
                schema: { type: "string", example: "POST" }
              }
            },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    error: { type: "string", example: "Method Not Allowed" },
                    message: { type: "string", example: "Use POST /api/admin/backfill with a valid X-Admin-Token header." }
                  }
                }
              }
            }
          }
        }
      },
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
          },
          "429": {
            description: "Rate limit exceeded"
          },
          "500": {
            description: "Failed to initiate administrative backfill"
          }
        }
      }
    }
  },
  externalDocs: {
    description: "Official Brussels Mobility Open Data Portal",
    url: "https://data.mobility.brussels/bike/api/counts/"
  }
});

export function renderSwaggerCss(): string {
  return `html { box-sizing: border-box; overflow-y: scroll; }
*, *:before, *:after { box-sizing: inherit; }
body { margin: 0; background: #ffffff; color: #0f172a; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
:focus-visible { outline: 2px solid #047857; outline-offset: 2px; }
.top-header { background: #f1f5f9; border-bottom: 1px solid #cbd5e1; padding: 16px 32px; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.top-header h1 { margin: 0; font-size: 18px; font-weight: 800; color: #047857; display: flex; align-items: center; gap: 10px; }
.top-header img { width: 30px; height: 30px; border-radius: 50%; object-fit: cover; }
.top-header a { color: #1d4ed8; text-decoration: none; font-weight: 700; font-size: 13px; padding: 8px 16px; min-height: 36px; display: inline-flex; align-items: center; background: #dbeafe; border-radius: 9999px; border: 1px solid #93c5fd; }
.top-header a:hover { background: #bfdbfe; }
.swagger-ui .topbar { display: none; }
.swagger-ui { max-width: 1200px; margin: 0 auto; padding: 20px; }
.swagger-ui .info .title { color: #0369a1; }
.swagger-ui .info .title small.version-stamp { background: #047857; color: #ffffff; }
.swagger-ui .info .title small { background: #334155; color: #ffffff; }
.swagger-ui .info .base-url, .swagger-ui .info p, .swagger-ui .info li, .swagger-ui .info a { color: #1e293b; }
.swagger-ui .scheme-container { background: #f8fafc; box-shadow: none; border-radius: 12px; border: 1px solid #cbd5e1; }
.swagger-ui .opblock { border-radius: 12px; box-shadow: 0 2px 4px rgba(0,0,0,0.05); }
.swagger-ui .opblock .opblock-summary-control { min-height: 44px; }
.swagger-ui .opblock .opblock-summary-method { background: #1d4ed8; color: #ffffff; font-weight: 800; }
.swagger-ui .opblock.opblock-get .opblock-summary-method { background: #1d4ed8; color: #ffffff; }
.swagger-ui .opblock.opblock-post .opblock-summary-method { background: #047857; color: #ffffff; }
.swagger-ui .opblock.opblock-put .opblock-summary-method { background: #b45309; color: #ffffff; }
.swagger-ui .opblock.opblock-delete .opblock-summary-method { background: #b91c1c; color: #ffffff; }
.swagger-ui .opblock.opblock-patch .opblock-summary-method { background: #0f766e; color: #ffffff; }
.swagger-ui .opblock .opblock-summary-description, .swagger-ui .opblock-tag, .swagger-ui .opblock-tag small { color: #1e293b; }
.swagger-ui select { min-height: 36px; color: #0f172a; background: #ffffff; border: 1px solid #64748b; }
`;
}

export function renderSwaggerHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Brussels Big Bike Counter - Swagger API Documentation</title>
  <link rel="icon" type="image/png" href="/favicon.png" />
  <link rel="stylesheet" href="/vendor/swagger-ui/swagger-ui.css" />
  <link rel="stylesheet" href="/api-docs/swagger.css" />
</head>
<body>
  <header class="top-header">
    <h1><img src="/images/fire_bike_logo_80.webp" alt="" width="30" height="30" /> Brussels Big Bike Counter — API &amp; User Guide (/docs)</h1>
    <a href="/">← Return to Dashboard</a>
  </header>
  <div id="swagger-ui-wrapper">
    <div id="swagger-ui"></div>
  </div>
  <script src="/vendor/swagger-ui/swagger-ui-bundle.js"></script>
  <script src="/vendor/swagger-ui/swagger-ui-standalone-preset.js"></script>
  <script src="/api-docs/swagger-init.js"></script>
</body>
</html>`;
}

export function renderSwaggerInitJs(): string {
  return `if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
  // No browser window event target available
} else window.addEventListener("load", function () {
  if (
    typeof SwaggerUIBundle !== "function" ||
    typeof SwaggerUIStandalonePreset === "undefined" ||
    !SwaggerUIStandalonePreset ||
    !SwaggerUIBundle.presets ||
    !SwaggerUIBundle.presets.apis
  ) {
    return;
  }
  var plugins = [];
  if (SwaggerUIBundle.plugins && SwaggerUIBundle.plugins.DownloadUrl) {
    plugins.push(SwaggerUIBundle.plugins.DownloadUrl);
  }
  SwaggerUIBundle({
    url: "/api-docs/openapi.json",
    dom_id: "#swagger-ui",
    deepLinking: true,
    validatorUrl: null,
    presets: [
      SwaggerUIBundle.presets.apis,
      SwaggerUIStandalonePreset
    ],
    plugins: plugins,
    layout: "StandaloneLayout",
    onComplete: function () {
      if (typeof document === "undefined" || typeof document.getElementById !== "function") return;
      var container = null;
      try {
        container = document.getElementById("swagger-ui");
      } catch (e) {
        return;
      }
      if (!container || typeof container.querySelectorAll !== "function") return;
      var selects = null;
      try {
        selects = container.querySelectorAll("select");
      } catch (e) {
        selects = null;
      }
      var selectLen = 0;
      try {
        var rawSelectLen = selects ? selects.length : 0;
        if (typeof rawSelectLen === "number" && isFinite(rawSelectLen) && rawSelectLen > 0) {
          selectLen = Math.floor(rawSelectLen);
        }
      } catch (e) {
        selectLen = 0;
      }
      for (var i = 0; i < selectLen; i++) {
        var sel = null;
        try {
          sel = selects[i];
          if (sel && typeof sel.getAttribute === "function" && typeof sel.setAttribute === "function") {
            var existingLabel = sel.getAttribute("aria-label");
            if (typeof existingLabel !== "string" || !existingLabel.trim()) {
              sel.setAttribute("aria-label", i === 0 ? "API Server" : "Parameter option " + (i + 1));
            }
          }
        } catch (e) {
          // Skip throwing select element so remaining controls still get labelled
        }
      }
      var nestedLinks = null;
      try {
        nestedLinks = container.querySelectorAll("button.opblock-summary-control a.nostyle");
      } catch (e) {
        nestedLinks = null;
      }
      var linkLen = 0;
      try {
        var rawLinkLen = nestedLinks ? nestedLinks.length : 0;
        if (typeof rawLinkLen === "number" && isFinite(rawLinkLen) && rawLinkLen > 0) {
          linkLen = Math.floor(rawLinkLen);
        }
      } catch (e) {
        linkLen = 0;
      }
      for (var j = 0; j < linkLen; j++) {
        var link = null;
        try {
          link = nestedLinks[j];
          if (!link) continue;
          if (typeof link.setAttribute === "function") {
            link.setAttribute("tabindex", "-1");
            link.setAttribute("role", "presentation");
          }
          if (typeof link.removeAttribute === "function") {
            link.removeAttribute("href");
          }
        } catch (e) {
          // Skip throwing nested link element so remaining controls still get hardened
        }
      }
    }
  });
});
`;
}
