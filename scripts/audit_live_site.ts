#!/usr/bin/env npx tsx
/**
 * Zero-credential, strictly read-only live site smoke & security header audit CLI
 * for Brussels Fast Bike Stats (https://fb.netdev.be).
 *
 * Usage:
 *   npx tsx scripts/audit_live_site.ts --base-url https://fb.netdev.be [--json|--markdown] [--timeout-ms 10000]
 */
import { pathToFileURL } from "node:url";

export type OutputFormat = "text" | "json" | "markdown";

export interface CliOptions {
  baseUrl: string;
  format: OutputFormat;
  timeoutMs: number;
  help: boolean;
}

export interface AuditCheck {
  id: string;
  endpoint: string;
  description: string;
  passed: boolean;
  expected: string;
  actual: string;
}

export interface AuditReport {
  baseUrl: string;
  auditedAt: string;
  timeoutMs: number;
  passed: boolean;
  summary: {
    total: number;
    passed: number;
    failed: number;
  };
  checks: AuditCheck[];
}

export interface AuditOptions {
  baseUrl: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export const DEFAULT_BASE_URL = "https://fb.netdev.be";
export const DEFAULT_TIMEOUT_MS = 10_000;
export const MIN_TIMEOUT_MS = 1_000;
export const MAX_TIMEOUT_MS = 30_000;
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

const UNSAFE_URL_CHARS_RE = /[\x00-\x1f\x7f-\x9f\\\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const UNSAFE_DISPLAY_CHARS_RE = /[\x00-\x1f\x7f-\x9f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g;
const RAW_AUTHORITY_AT_RE = /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:\/*|\/{2,})[^/?#]*@/;

export function normalizeBaseUrl(raw: string): string {
  if (typeof raw !== "string") {
    throw new Error("--base-url must be a non-empty http(s) URL");
  }
  if (UNSAFE_URL_CHARS_RE.test(raw)) {
    throw new Error("Invalid characters in --base-url");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("--base-url must be a non-empty http(s) URL");
  }
  if (RAW_AUTHORITY_AT_RE.test(trimmed)) {
    throw new Error("Credentials are not allowed in --base-url");
  }
  if (/[?#]/.test(trimmed)) {
    throw new Error("--base-url must not include query parameters or URL fragments");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid --base-url: "${raw}"`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported protocol "${parsed.protocol}" in --base-url; expected http: or https:`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials are not allowed in --base-url");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("--base-url must not include query parameters or URL fragments");
  }
  // Strip trailing slashes while preserving any base path
  const serialized = parsed.toString().replace(/\/+$/, "");
  return serialized;
}

export function clampTimeoutMs(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(raw)));
}

function parseTimeoutArg(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid --timeout-ms value: "${raw}"`);
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid --timeout-ms value: "${raw}"`);
  }
  return parsed;
}

export function parseCliArgs(argv: string[]): CliOptions {
  let baseUrl = DEFAULT_BASE_URL;
  let format: OutputFormat = "text";
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--json") {
      format = "json";
    } else if (arg === "--markdown" || arg === "--md") {
      format = "markdown";
    } else if (arg === "--base-url") {
      const next = argv[++i];
      if (typeof next !== "string" || !next.trim() || next.trim().startsWith("-")) {
        throw new Error("Missing value for --base-url");
      }
      baseUrl = next;
    } else if (arg.startsWith("--base-url=")) {
      baseUrl = arg.slice("--base-url=".length);
    } else if (arg === "--timeout-ms") {
      const next = argv[++i];
      if (typeof next !== "string" || !next.trim() || next.trim().startsWith("-")) {
        throw new Error("Missing value for --timeout-ms");
      }
      timeoutMs = parseTimeoutArg(next);
    } else if (arg.startsWith("--timeout-ms=")) {
      timeoutMs = parseTimeoutArg(arg.slice("--timeout-ms=".length));
    } else {
      throw new Error(`Unknown argument: "${arg}"`);
    }
  }

  return {
    baseUrl: help ? baseUrl : normalizeBaseUrl(baseUrl),
    format,
    timeoutMs: clampTimeoutMs(timeoutMs),
    help,
  };
}

export function isCacheControlSane(
  cacheControl: string | null,
  maxAllowedMaxAgeSeconds: number
): { ok: boolean; reason: string } {
  if (!Number.isFinite(maxAllowedMaxAgeSeconds) || maxAllowedMaxAgeSeconds < 0) {
    return { ok: false, reason: `invalid maxAllowedMaxAgeSeconds threshold (${maxAllowedMaxAgeSeconds})` };
  }
  if (!cacheControl || !cacheControl.trim()) {
    return { ok: true, reason: "absent (browser default revalidation)" };
  }
  const normalized = cacheControl.trim();
  if (/[\x00-\x1f\x7f-\x9f]/.test(normalized)) {
    return { ok: false, reason: `contains control characters ("${sanitizeTextLine(normalized)}")` };
  }
  {
    let inQuotes = false;
    for (let i = 0; i < normalized.length; i++) {
      const ch = normalized[i];
      if (ch === "\\" && inQuotes && i + 1 < normalized.length) {
        i++;
        continue;
      }
      if (ch === '"') inQuotes = !inQuotes;
    }
    if (inQuotes) {
      return { ok: false, reason: `contains unbalanced quotes ("${normalized}")` };
    }
  }
  if (/(?:^|[,;\s])"?immutable"?(?:$|[,;\s=])/i.test(normalized)) {
    return { ok: false, reason: `contains immutable ("${normalized}")` };
  }
  if (/(?:^|[,;\s])"(?:s-maxage|max-age)"(?=$|[,;\s=])/i.test(normalized) || /(?:^|[,;\s])(?:s-maxage|max-age)(?=$|[,;\s])/i.test(normalized)) {
    return { ok: false, reason: `contains invalid or bare max-age/s-maxage directive ("${normalized}")` };
  }
  const directives = [
    ...normalized.matchAll(/(?:^|[,;\s])(s-maxage|max-age)\s*=\s*(?:"([^"]*)"([^,;\s]*)|([^,;\s]*))/gi),
  ];
  const seenDirectives = new Set<string>();
  for (const match of directives) {
    const name = match[1].toLowerCase();
    if (seenDirectives.has(name)) {
      return {
        ok: false,
        reason: `contains duplicate ${name} directive ("${normalized}")`,
      };
    }
    seenDirectives.add(name);
    const rawVal = match[2] ?? match[4] ?? "";
    const trailing = match[3] ?? "";
    if (trailing || !/^\d+$/.test(rawVal)) {
      return {
        ok: false,
        reason: `invalid ${name} value "${rawVal}${trailing}" ("${normalized}")`,
      };
    }
    const maxAge = Number(rawVal);
    if (!Number.isSafeInteger(maxAge) || maxAge > maxAllowedMaxAgeSeconds) {
      return {
        ok: false,
        reason: `${name}=${rawVal}s exceeds ${maxAllowedMaxAgeSeconds}s ("${normalized}")`,
      };
    }
  }
  return { ok: true, reason: normalized };
}

function checkNoXPoweredBy(endpoint: string, idPrefix: string, headers: Headers): AuditCheck {
  const poweredBy = headers.get("x-powered-by");
  const passed = poweredBy === null;
  return {
    id: `${idPrefix}-no-x-powered-by`,
    endpoint,
    description: `Absence of x-powered-by header on ${endpoint}`,
    passed,
    expected: "header absent",
    actual: poweredBy !== null ? `leaked: "${poweredBy || "(empty)"}"` : "absent",
  };
}

const MAX_REDIRECTS = 5;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

function validateRedirectTarget(
  requestUrlStr: string,
  targetUrlStr: string,
  isRelativeLocation: boolean
): { ok: true; url: string } | { ok: false; error: string } {
  if (UNSAFE_URL_CHARS_RE.test(targetUrlStr)) {
    return { ok: false, error: "Invalid characters in redirect URL rejected" };
  }
  const trimmedTarget = targetUrlStr.trim();
  if (!trimmedTarget) {
    return {
      ok: false,
      error: isRelativeLocation
        ? "Redirect response missing Location header"
        : "Redirected response missing final URL",
    };
  }
  if (RAW_AUTHORITY_AT_RE.test(trimmedTarget)) {
    return { ok: false, error: "Redirect URL must not contain embedded credentials" };
  }
  try {
    const requestUrl = new URL(requestUrlStr);
    const finalUrl = isRelativeLocation
      ? new URL(trimmedTarget, requestUrlStr)
      : new URL(trimmedTarget);
    if (finalUrl.protocol !== "https:" && finalUrl.protocol !== "http:") {
      return { ok: false, error: `Unsupported redirect protocol ${finalUrl.protocol}` };
    }
    if (requestUrl.protocol === "https:" && finalUrl.protocol !== "https:") {
      return { ok: false, error: `Insecure redirect protocol downgrade to ${finalUrl.protocol}` };
    }
    if (finalUrl.username || finalUrl.password) {
      return { ok: false, error: "Redirect URL must not contain embedded credentials" };
    }
    const isSafeUpgradePort =
      requestUrl.port === "" || requestUrl.port === "80"
        ? finalUrl.port === "" || finalUrl.port === "443"
        : finalUrl.port === requestUrl.port;
    const isSameHostHttpsUpgrade =
      requestUrl.protocol === "http:" &&
      finalUrl.protocol === "https:" &&
      finalUrl.hostname.toLowerCase() === requestUrl.hostname.toLowerCase() &&
      isSafeUpgradePort;
    if (!isSameHostHttpsUpgrade && finalUrl.origin !== requestUrl.origin) {
      return { ok: false, error: `Cross-origin redirect rejected (${requestUrl.origin} -> ${finalUrl.origin})` };
    }
    return { ok: true, url: finalUrl.toString() };
  } catch {
    return { ok: false, error: "Unparseable redirect URL rejected" };
  }
}

async function safeGet(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<{ response?: Response; deadlineMs?: number; error?: string }> {
  let currentUrl = url;
  const deadline = Date.now() + timeoutMs;

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const rawRemainingMs = deadline - Date.now();
    if (rawRemainingMs <= 0) {
      return { error: "TimeoutError: Request exceeded timeout across redirects" };
    }
    const remainingMs = Math.min(MAX_TIMEOUT_MS, rawRemainingMs);
    try {
      const response = await fetchImpl(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(remainingMs),
        headers: {
          Accept: "*/*",
        },
      });
      if (response.redirected) {
        if (!response.url || !response.url.trim()) {
          cancelBodyQuietly(response);
          return { error: "Redirected response missing final URL" };
        }
        const check = validateRedirectTarget(currentUrl, response.url, false);
        if ('error' in check) {
          cancelBodyQuietly(response);
          return { error: check.error };
        }
        return { response, deadlineMs: deadline };
      }
      if (REDIRECT_STATUS_CODES.has(response.status)) {
        const location = response.headers.get("location");
        cancelBodyQuietly(response);
        if (typeof location !== "string" || !location.trim()) {
          return { error: `Redirect HTTP ${response.status} missing Location header` };
        }
        if (redirects >= MAX_REDIRECTS) {
          return { error: `Exceeded maximum redirect depth (${MAX_REDIRECTS})` };
        }
        const check = validateRedirectTarget(currentUrl, location, true);
        if ('error' in check) {
          return { error: check.error };
        }
        currentUrl = check.url;
        continue;
      }
      return { response, deadlineMs: deadline };
    } catch (err: unknown) {
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      return { error: message };
    }
  }
  return { error: `Exceeded maximum redirect depth (${MAX_REDIRECTS})` };
}

async function readResponseTextBounded(
  response: Response,
  maxBytes: number
): Promise<string> {
  const declaredCl = response.headers.get("content-length");
  if (declaredCl !== null && declaredCl.trim() !== "") {
    const trimmedCl = declaredCl.trim();
    if (/^\d+$/.test(trimmedCl)) {
      const parsedCl = Number(trimmedCl);
      if (Number.isFinite(parsedCl) && parsedCl > maxBytes) {
        cancelBodyQuietly(response);
        throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes)`);
      }
    }
  }
  const body = response.body;
  if (!body || typeof body.getReader !== "function") {
    const fallbackText = await response.text();
    if (Buffer.byteLength(fallbackText, "utf8") > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes)`);
    }
    return fallbackText;
  }
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  let result = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          try {
            const cancelPromise = reader.cancel();
            if (cancelPromise && typeof cancelPromise.catch === "function") {
              cancelPromise.catch(() => {});
            }
          } catch {
            // Ignore reader cancel errors
          }
          throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes)`);
        }
        result += decoder.decode(value, { stream: true });
      }
    }
    result += decoder.decode();
    return result;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore lock release errors
    }
  }
}

async function safeReadText(
  response: Response,
  deadlineMs?: number,
  maxBytes: number = MAX_RESPONSE_BYTES
): Promise<{ text?: string; error?: string }> {
  if (deadlineMs === undefined) {
    try {
      return { text: await readResponseTextBounded(response, maxBytes) };
    } catch (err: unknown) {
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      return { error: message };
    }
  }
  const rawRemainingMs = deadlineMs - Date.now();
  if (rawRemainingMs <= 0) {
    cancelBodyQuietly(response);
    return { error: "TimeoutError: Request exceeded timeout while reading body" };
  }
  const remainingMs = Math.min(MAX_TIMEOUT_MS, rawRemainingMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const readPromise = readResponseTextBounded(response, maxBytes);
    // Prevent unhandled rejection if timeout wins the race before readPromise settles
    readPromise.catch(() => {});
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        cancelBodyQuietly(response);
        const timeoutErr = new Error("Request exceeded timeout while reading body");
        timeoutErr.name = "TimeoutError";
        reject(timeoutErr);
      }, remainingMs);
    });
    return { text: await Promise.race([readPromise, timeoutPromise]) };
  } catch (err: unknown) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { error: message };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function cancelBodyQuietly(response: Response): void {
  try {
    const promise = response.body?.cancel?.();
    if (promise && typeof promise.catch === "function") {
      promise.catch(() => {});
    }
  } catch {
    // Ignore body cancellation errors
  }
}

function hasPositiveMaxAge(hsts: string | null): boolean {
  if (!hsts || /[\x00-\x1f\x7f-\x9f]/.test(hsts)) return false;
  // Reject unbalanced double quotes and extract unquoted directive segments
  // so values like foo="x max-age=31536000 y" cannot spoof a valid HSTS header.
  let inQuotes = false;
  let unquoted = "";
  for (let i = 0; i < hsts.length; i++) {
    const ch = hsts[i];
    if (ch === "\\" && inQuotes && i + 1 < hsts.length) {
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      unquoted += '"';
      continue;
    }
    if (!inQuotes) {
      unquoted += ch;
    }
  }
  if (inQuotes) return false;
  if (
    /(?:^|[,;\s])"?max-age"?(?=$|[,;\s])/i.test(hsts) ||
    /(?:^|[,;\s])"max-age"\s*=/i.test(hsts) ||
    /(?:^|[,;\s])"?max-age"?(?=$|[,;\s])/i.test(unquoted) ||
    /(?:^|[,;\s])"max-age"\s*=/i.test(unquoted)
  ) {
    return false;
  }
  const allDirectives = [...hsts.matchAll(/(?:^|[,;\s])max-age\s*=\s*(?:"([^"]*)"([^,;\s]*)|([^,;\s]*))/gi)];
  const unquotedDirectives = [...unquoted.matchAll(/(?:^|[,;\s])max-age\s*=\s*(?:""([^,;\s]*)|([^,;\s]*))/gi)];
  if (allDirectives.length !== 1 || unquotedDirectives.length !== 1) return false;
  // Also reject max-age appearing anywhere inside a non-max-age quoted attribute value
  const segments = unquoted.split(/[;,]/);
  let foundMaxAgeSegment = false;
  for (const seg of segments) {
    const trimmed = seg.trim();
    if (!trimmed) continue;
    if (/^max-age\s*=/i.test(trimmed)) {
      if (foundMaxAgeSegment) return false;
      foundMaxAgeSegment = true;
    } else if (/(?:^|[\s=])max-age\s*=/i.test(trimmed)) {
      return false;
    }
  }
  if (!foundMaxAgeSegment) return false;
  const rawVal = allDirectives[0][1] ?? allDirectives[0][3] ?? "";
  const trailing = allDirectives[0][2] ?? "";
  if (trailing || !/^\d+$/.test(rawVal)) return false;
  const value = Number(rawVal);
  return Number.isSafeInteger(value) && value > 0;
}

export async function runLiveSiteAudit(options: AuditOptions): Promise<AuditReport> {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const timeoutMs = clampTimeoutMs(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const checks: AuditCheck[] = [];

  // 1. GET / — Home page status & security headers
  {
    const endpoint = "/";
    const { response, error } = await safeGet(`${baseUrl}${endpoint}`, timeoutMs, fetchImpl);
    if (error || !response) {
      checks.push({
        id: "home-fetch",
        endpoint,
        description: "GET / reachable within timeout",
        passed: false,
        expected: "HTTP 200",
        actual: error || "No response",
      });
    } else {
      checks.push({
        id: "home-status",
        endpoint,
        description: "GET / returns HTTP 200",
        passed: response.status === 200,
        expected: "200",
        actual: String(response.status),
      });

      const hsts = response.headers.get("strict-transport-security");
      checks.push({
        id: "home-hsts",
        endpoint,
        description: "Strict-Transport-Security header present with positive max-age",
        passed: hasPositiveMaxAge(hsts),
        expected: "max-age=<positive>",
        actual: hsts ?? "missing",
      });

      const xcto = response.headers.get("x-content-type-options");
      checks.push({
        id: "home-xcto",
        endpoint,
        description: "X-Content-Type-Options header equals nosniff",
        passed: (xcto ?? "").trim().toLowerCase() === "nosniff",
        expected: "nosniff",
        actual: xcto ?? "missing",
      });

      const xfo = response.headers.get("x-frame-options");
      checks.push({
        id: "home-xfo",
        endpoint,
        description: "X-Frame-Options header equals DENY",
        passed: (xfo ?? "").trim().toUpperCase() === "DENY",
        expected: "DENY",
        actual: xfo ?? "missing",
      });

      const csp = response.headers.get("content-security-policy");
      checks.push({
        id: "home-csp",
        endpoint,
        description: "Content-Security-Policy header present",
        passed: Boolean(csp && csp.trim().length > 0),
        expected: "non-empty CSP directive",
        actual: csp ? `present (${csp.length} chars)` : "missing",
      });

      const hasUnpkg = Boolean(csp && /unpkg\.com/i.test(csp));
      checks.push({
        id: "home-csp-no-unpkg",
        endpoint,
        description: "Content-Security-Policy omits unpkg.com",
        passed: Boolean(csp && !hasUnpkg),
        expected: "absent unpkg.com",
        actual: !csp ? "missing CSP" : hasUnpkg ? "leaked unpkg.com in CSP" : "clean",
      });

      const referrerPolicy = response.headers.get("referrer-policy");
      checks.push({
        id: "home-referrer-policy",
        endpoint,
        description: "Referrer-Policy header present",
        passed: Boolean(referrerPolicy && referrerPolicy.trim().length > 0),
        expected: "non-empty Referrer-Policy",
        actual: referrerPolicy ?? "missing",
      });

      const permissionsPolicy = response.headers.get("permissions-policy");
      checks.push({
        id: "home-permissions-policy",
        endpoint,
        description: "Permissions-Policy header present",
        passed: Boolean(permissionsPolicy && permissionsPolicy.trim().length > 0),
        expected: "non-empty Permissions-Policy",
        actual: permissionsPolicy ?? "missing",
      });

      checks.push(checkNoXPoweredBy(endpoint, "home", response.headers));
      cancelBodyQuietly(response);
    }
  }

  // 2. GET /api/healthz — JSON health payload (must NOT be SPA HTML fallback)
  {
    const endpoint = "/api/healthz";
    const { response, deadlineMs, error } = await safeGet(`${baseUrl}${endpoint}`, timeoutMs, fetchImpl);
    if (error || !response) {
      checks.push({
        id: "healthz-fetch",
        endpoint,
        description: "GET /api/healthz reachable within timeout",
        passed: false,
        expected: "HTTP 200 application/json",
        actual: error || "No response",
      });
    } else {
      checks.push({
        id: "healthz-status",
        endpoint,
        description: "GET /api/healthz returns HTTP 200",
        passed: response.status === 200,
        expected: "200",
        actual: String(response.status),
      });

      const contentType = response.headers.get("content-type") ?? "";
      const isJsonContentType = /^\s*application\/(?:[a-z0-9.+-]+\+)?json\s*(?:;|$)/i.test(contentType);
      const isHtmlFallback = /(?:^|,)\s*text\/html\b/i.test(contentType);
      const hasDuplicateMediaType = /,\s*[a-z0-9.+-]+\/[a-z0-9.+-]+/i.test(contentType);
      checks.push({
        id: "healthz-content-type-json",
        endpoint,
        description: "GET /api/healthz Content-Type is application/json (not SPA HTML fallback)",
        passed: isJsonContentType && !isHtmlFallback && !hasDuplicateMediaType,
        expected: "contains application/json",
        actual: isHtmlFallback
          ? `SPA HTML fallback detected ("${contentType}")`
          : hasDuplicateMediaType
            ? `ambiguous comma-joined Content-Type ("${contentType}")`
            : contentType || "missing",
      });

      const { text: bodyText, error: bodyError } = await safeReadText(response, deadlineMs);
      let jsonPassed = false;
      let jsonActual = "";
      if (bodyError !== undefined || bodyText === undefined) {
        jsonActual = `body read failed (${bodyError ?? "unknown error"})`;
      } else {
        try {
          const parsed = JSON.parse(bodyText) as Record<string, unknown>;
          if (
            parsed &&
            typeof parsed === "object" &&
            !Array.isArray(parsed) &&
            Object.prototype.hasOwnProperty.call(parsed, "status") &&
            parsed.status === "ok"
          ) {
            jsonPassed = true;
            jsonActual = 'valid JSON with status="ok"';
          } else {
            jsonActual = `JSON missing status="ok" (got status=${JSON.stringify(parsed?.status)})`;
          }
        } catch {
          const looksLikeHtml = /^\s*<(?:!doctype|html)/i.test(bodyText);
          jsonActual = looksLikeHtml
            ? "HTML document returned instead of JSON (SPA fallback)"
            : `invalid JSON (${bodyText.slice(0, 60).replace(/\s+/g, " ").trim() || "empty body"})`;
        }
      }
      checks.push({
        id: "healthz-json-body",
        endpoint,
        description: "GET /api/healthz body is valid JSON with status=ok",
        passed: jsonPassed,
        expected: '{"status":"ok",...}',
        actual: jsonActual,
      });

      checks.push(checkNoXPoweredBy(endpoint, "healthz", response.headers));
    }
  }

  // 3. GET /nd-analytics.js — Status, non-immutable Cache-Control & no x-powered-by
  {
    const endpoint = "/nd-analytics.js";
    const { response, error } = await safeGet(`${baseUrl}${endpoint}`, timeoutMs, fetchImpl);
    if (error || !response) {
      checks.push({
        id: "nd-analytics-fetch",
        endpoint,
        description: "GET /nd-analytics.js reachable within timeout",
        passed: false,
        expected: "HTTP 200",
        actual: error || "No response",
      });
    } else {
      checks.push({
        id: "nd-analytics-status",
        endpoint,
        description: "GET /nd-analytics.js returns HTTP 200",
        passed: response.status === 200,
        expected: "200",
        actual: String(response.status),
      });

      const cc = response.headers.get("cache-control");
      const ccCheck = isCacheControlSane(cc, 86_400);
      checks.push({
        id: "nd-analytics-cache-control",
        endpoint,
        description: "/nd-analytics.js Cache-Control is sane (not immutable, max-age <= 86400s)",
        passed: ccCheck.ok,
        expected: "not immutable, max-age <= 86400",
        actual: ccCheck.reason,
      });

      checks.push(checkNoXPoweredBy(endpoint, "nd-analytics", response.headers));
      cancelBodyQuietly(response);
    }
  }

  // 4. GET /sw.js — Status, non-immutable Cache-Control & no x-powered-by
  {
    const endpoint = "/sw.js";
    const { response, error } = await safeGet(`${baseUrl}${endpoint}`, timeoutMs, fetchImpl);
    if (error || !response) {
      checks.push({
        id: "sw-fetch",
        endpoint,
        description: "GET /sw.js reachable within timeout",
        passed: false,
        expected: "HTTP 200",
        actual: error || "No response",
      });
    } else {
      checks.push({
        id: "sw-status",
        endpoint,
        description: "GET /sw.js returns HTTP 200",
        passed: response.status === 200,
        expected: "200",
        actual: String(response.status),
      });

      const cc = response.headers.get("cache-control");
      const ccCheck = isCacheControlSane(cc, 3_600);
      checks.push({
        id: "sw-cache-control",
        endpoint,
        description: "/sw.js Cache-Control is sane (not immutable, max-age <= 3600s)",
        passed: ccCheck.ok,
        expected: "not immutable, max-age <= 3600",
        actual: ccCheck.reason,
      });

      checks.push(checkNoXPoweredBy(endpoint, "sw", response.headers));
      cancelBodyQuietly(response);
    }
  }

  // 5. GET /server.cjs & /server.cjs.map — Must NOT expose backend bundle or source maps
  for (const [idPrefix, endpoint] of [
    ["server-cjs", "/server.cjs"],
    ["server-cjs-map", "/server.cjs.map"],
  ] as const) {
    const { response, deadlineMs, error } = await safeGet(`${baseUrl}${endpoint}`, timeoutMs, fetchImpl);
    if (error || !response) {
      checks.push({
        id: `${idPrefix}-not-exposed`,
        endpoint,
        description: `${endpoint} must not expose backend source or sourcemaps`,
        passed: false,
        expected: "404 or SPA HTML fallback (never backend bundle)",
        actual: error || "No response",
      });
    } else {
      const ct = (response.headers.get("content-type") ?? "").toLowerCase();
      const { text: bodyText, error: bodyError } = await safeReadText(response, deadlineMs);
      if (bodyError !== undefined || bodyText === undefined) {
        checks.push({
          id: `${idPrefix}-not-exposed`,
          endpoint,
          description: `${endpoint} must not expose backend source or sourcemaps`,
          passed: false,
          expected: "non-200 or SPA HTML fallback",
          actual: `body read failed (${bodyError ?? "unknown error"})`,
        });
      } else {
        const trimmedStart = bodyText.trimStart();
        const contentDisposition = response.headers.get("content-disposition") ?? "";
        const isAttachmentDownload = /^\s*attachment\s*(?:;|$)/i.test(contentDisposition);
        const isExplicitNonHtmlAsset = /(?:^|,)\s*(?:(?:application|text)\/(?:x-)?(?:javascript|ecmascript|jscript|js|json|sourcemap|source-map|node|sh)|text\/plain|application\/(?:(?:[a-z0-9.+-]+\+)?json|octet-stream|binary|x-binary|wasm))\s*(?:;|,|$)/i.test(ct);
        const looksLikeHtml =
          !isAttachmentDownload &&
          !isExplicitNonHtmlAsset &&
          (/^\s*<(?:!doctype|html)\b/i.test(bodyText) ||
            (/^\s*text\/html\s*(?:;|$)/i.test(ct) && trimmedStart.startsWith("<")));
        const looksExposed =
          response.status >= 200 &&
          response.status < 300 &&
          !looksLikeHtml &&
          trimmedStart.length > 0;
        checks.push({
          id: `${idPrefix}-not-exposed`,
          endpoint,
          description: `${endpoint} must not expose backend source or sourcemaps`,
          passed: !looksExposed,
          expected: "non-200 or SPA HTML fallback",
          actual: looksExposed
            ? `EXPOSED HTTP ${response.status} (${ct || "unknown"}, ${bodyText.length} bytes)`
            : `HTTP ${response.status} (${ct || "no content-type"})`,
        });
      }
    }
  }

  const passedCount = checks.filter((c) => c.passed).length;
  const failedCount = checks.length - passedCount;

  return {
    baseUrl,
    auditedAt: new Date().toISOString(),
    timeoutMs,
    passed: failedCount === 0,
    summary: {
      total: checks.length,
      passed: passedCount,
      failed: failedCount,
    },
    checks,
  };
}

function escapeMarkdownCell(value: string): string {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "\\`")
    .replace(UNSAFE_DISPLAY_CHARS_RE, " ");
}

export function formatMarkdownReport(report: AuditReport): string {
  const statusBadge = report.passed ? "PASS" : "FAIL";
  const lines: string[] = [
    `## Live Site Audit — ${escapeMarkdownCell(report.baseUrl)} (${statusBadge})`,
    "",
    `- **Audited At (UTC):** \`${escapeMarkdownCell(report.auditedAt)}\``,
    `- **Timeout:** \`${report.timeoutMs}ms\``,
    `- **Summary:** ${report.summary.passed}/${report.summary.total} passed, ${report.summary.failed} failed`,
    "",
    "| Status | Endpoint | Check | Expected | Actual |",
    "| :--- | :--- | :--- | :--- | :--- |",
  ];

  for (const check of report.checks) {
    const icon = check.passed ? "PASS" : "FAIL";
    lines.push(
      `| **${icon}** | \`${escapeMarkdownCell(check.endpoint)}\` | ${escapeMarkdownCell(check.description)} | ${escapeMarkdownCell(check.expected)} | ${escapeMarkdownCell(check.actual)} |`
    );
  }

  return lines.join("\n");
}

function sanitizeTextLine(value: string): string {
  return String(value ?? "").replace(UNSAFE_DISPLAY_CHARS_RE, " ");
}

export function formatTextReport(report: AuditReport): string {
  const lines: string[] = [
    `Live Site Audit: ${sanitizeTextLine(report.baseUrl)} [${report.passed ? "PASS" : "FAIL"}]`,
    `Summary: ${report.summary.passed}/${report.summary.total} passed, ${report.summary.failed} failed (timeout ${report.timeoutMs}ms)`,
    "",
  ];
  for (const check of report.checks) {
    const tag = check.passed ? "PASS" : "FAIL";
    lines.push(`[${tag}] ${sanitizeTextLine(check.endpoint)} (${sanitizeTextLine(check.id)}): ${sanitizeTextLine(check.description)}`);
    if (!check.passed) {
      lines.push(`       expected: ${sanitizeTextLine(check.expected)}`);
      lines.push(`       actual:   ${sanitizeTextLine(check.actual)}`);
    }
  }
  return lines.join("\n");
}

function printUsage(): void {
  console.log(
    [
      "Usage: npx tsx scripts/audit_live_site.ts [options]",
      "",
      "Zero-credential, strictly read-only live site smoke & security header audit.",
      "",
      "Options:",
      `  --base-url <url>     Target base URL (default: ${DEFAULT_BASE_URL})`,
      "  --json               Emit structured JSON report",
      "  --markdown           Emit Markdown table report",
      `  --timeout-ms <ms>    Per-request HTTP timeout in ms (default: ${DEFAULT_TIMEOUT_MS}, range ${MIN_TIMEOUT_MS}-${MAX_TIMEOUT_MS})`,
      "  -h, --help           Show this help message",
    ].join("\n")
  );
}

async function main(): Promise<void> {
  let opts: CliOptions;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    printUsage();
    process.exit(2);
  }

  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  const report = await runLiveSiteAudit({
    baseUrl: opts.baseUrl,
    timeoutMs: opts.timeoutMs,
  });

  if (opts.format === "json") {
    console.log(JSON.stringify(report, null, 2));
  } else if (opts.format === "markdown") {
    console.log(formatMarkdownReport(report));
  } else {
    console.log(formatTextReport(report));
  }

  process.exit(report.passed ? 0 : 1);
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  main().catch((err: unknown) => {
    console.error("Unexpected audit error:", err);
    process.exit(1);
  });
}
