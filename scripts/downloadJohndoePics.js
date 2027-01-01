import fs from 'fs';
import path from 'path';
import https from 'https';
import { pathToFileURL } from 'url';

const DEST_DIR = path.join(process.cwd(), 'public', 'images', 'counters');

if (!fs.existsSync(DEST_DIR)) {
  fs.mkdirSync(DEST_DIR, { recursive: true });
}

export const COUNTERS = [
  'CB1101', 'CB1142', 'CB1143', 'CB2105', 'CAT17', 'CB02411',
  'CB1599', 'CB1699', 'CEE016', 'CEK049', 'CEK18', 'CEK31',
  'CEV011', 'CJE181', 'CJM90', 'CLW239', 'COM205', 'CVT387'
];

const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 25 * 1024 * 1024;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const VALID_COUNTER_ID_SET = new Set(COUNTERS);

function isDisallowedHost(hostname) {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    !host ||
    host.includes('%') ||
    (!host.includes(':') && !host.includes('.')) ||
    host === 'localhost' ||
    host === 'ip6-localhost' ||
    host === 'ip6-loopback' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.localnet') ||
    host.endsWith('.lan') ||
    host.endsWith('.corp') ||
    host.endsWith('.intranet') ||
    host.endsWith('.arpa') ||
    host.endsWith('.onion') ||
    host.endsWith('.invalid') ||
    host.endsWith('.example') ||
    host.endsWith('.test') ||
    host.endsWith('.alt') ||
    host === 'nip.io' ||
    host.endsWith('.nip.io') ||
    host === 'sslip.io' ||
    host.endsWith('.sslip.io') ||
    host === 'xip.io' ||
    host.endsWith('.xip.io') ||
    host === 'lvh.me' ||
    host.endsWith('.lvh.me') ||
    host === 'localtest.me' ||
    host.endsWith('.localtest.me') ||
    host === 'vcap.me' ||
    host.endsWith('.vcap.me') ||
    host === 'traefik.me' ||
    host.endsWith('.traefik.me') ||
    host === 'local.gd' ||
    host.endsWith('.local.gd') ||
    host === 'rbndr.us' ||
    host.endsWith('.rbndr.us') ||
    host === 'rebind.network' ||
    host.endsWith('.rebind.network') ||
    host === 'metadata' ||
    host === 'instance-data' ||
    host === 'metadata.aws' ||
    host.endsWith('.metadata.aws') ||
    host === 'metadata.azure.com' ||
    host.endsWith('.metadata.azure.com') ||
    host === 'metadata.goog' ||
    host.endsWith('.metadata.goog') ||
    host === 'metadata.google' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.packet.net' ||
    host === 'metadata.oraclecloud.com' ||
    host === 'metadata.platformequinix.com' ||
    host === 'metadata.tencentyun.com' ||
    host === 'metadata.aliyun.com' ||
    host.endsWith('.metadata.aliyun.com') ||
    host === 'metadata.hetzner.cloud' ||
    host.endsWith('.metadata.hetzner.cloud') ||
    host === 'metadata.digitalocean.com' ||
    host.endsWith('.metadata.digitalocean.com') ||
    host === 'kubernetes' ||
    host === 'kubernetes.default' ||
    host.endsWith('.svc') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return true;
    const [a, b, c] = octets;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (
      a === 192 &&
      (b === 168 ||
        (b === 0 && (c === 0 || c === 2)) ||
        (b === 31 && c === 196) ||
        (b === 52 && c === 193) ||
        (b === 88 && c === 99) ||
        (b === 175 && c === 48))
    ) {
      return true;
    }
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
    if (a === 203 && b === 0 && c === 113) return true;
  }
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host === '::' ||
      host.startsWith('::ffff:') ||
      host.startsWith('64:ff9b:') ||
      host.startsWith('100::') ||
      host.startsWith('2002:') ||
      host.startsWith('2001::') ||
      /^2001:(?:[0-9a-f]{1,2}|1[0-9a-f]{2}|3[0-9a-f]):/.test(host) ||
      host.startsWith('2001:db8:') ||
      host.startsWith('3fff::') ||
      /^3fff:[0-9a-f]{1,3}:/.test(host) ||
      host.startsWith('5f00:') ||
      /^::(?!1$)[0-9a-f]{1,4}(?::[0-9a-f]{1,4})?$/.test(host) ||
      /^fe[89ab][0-9a-f]:/.test(host) ||
      /^fe[c-f][0-9a-f]:/.test(host) ||
      /^f[cd][0-9a-f]{2}:/.test(host) ||
      /^ff[0-9a-f]{2}:/.test(host)
    ) {
      return true;
    }
  }
  return false;
}

export function validateDownloadUrl(rawUrl, baseUrl) {
  if (
    typeof rawUrl !== 'string' ||
    !rawUrl.trim() ||
    /[\x00-\x1f\x7f-\x9f\\\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(rawUrl)
  ) {
    throw new Error('Invalid download URL');
  }
  const trimmedUrl = rawUrl.trim();
  if (/^(?:[a-zA-Z][a-zA-Z0-9+.-]*:\/*|\/{2,})[^/?#]*@/.test(trimmedUrl)) {
    throw new Error('Refusing download URL with embedded credentials');
  }
  let parsed;
  try {
    parsed = baseUrl ? new URL(trimmedUrl, baseUrl) : new URL(trimmedUrl);
  } catch {
    throw new Error(`Invalid download URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Refusing non-HTTPS download URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Refusing download URL with embedded credentials');
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    throw new Error(`Refusing non-default HTTPS download port: ${parsed.port}`);
  }
  if (isDisallowedHost(parsed.hostname)) {
    throw new Error(`Refusing disallowed download host: ${parsed.hostname}`);
  }
  return parsed.toString();
}

function downloadUrlToFile(url, destPath, counterId, httpsImpl, fsImpl, redirectCount = 0, deadlineMs = Date.now() + REQUEST_TIMEOUT_MS) {
  if (!Number.isInteger(redirectCount) || redirectCount < 0 || redirectCount > MAX_REDIRECTS) {
    return Promise.reject(new Error(`Exceeded maximum redirect depth (${MAX_REDIRECTS}) for ${counterId}`));
  }
  const remainingMs = deadlineMs - Date.now();
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return Promise.reject(new Error(`Download request timed out for ${counterId}`));
  }
  if (typeof fsImpl?.lstatSync === 'function') {
    try {
      const destStat = fsImpl.lstatSync(destPath);
      if (destStat.isSymbolicLink()) {
        return Promise.reject(new Error(`Refusing to overwrite symlink destination for ${counterId}`));
      }
      if (destStat.isDirectory?.()) {
        return Promise.reject(new Error(`Refusing to overwrite directory destination for ${counterId}`));
      }
      if (typeof destStat.isFile === 'function' && !destStat.isFile()) {
        return Promise.reject(new Error(`Refusing to overwrite non-regular file destination for ${counterId}`));
      }
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        return Promise.reject(err);
      }
    }
  }
  let safeUrl;
  try {
    safeUrl = validateDownloadUrl(url);
  } catch (err) {
    return Promise.reject(err);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let receivedBytes = 0;
    let req = null;
    let currentResponse = null;
    let pendingDestroy = false;
    const destroyReq = () => {
      if (req) {
        req.destroy?.();
      } else {
        pendingDestroy = true;
      }
    };
    const fsConsts = fsImpl?.constants;
    const nonBlockFlag =
      fsConsts && typeof fsConsts.O_NONBLOCK === 'number' && fsConsts.O_NONBLOCK !== 0
        ? fsConsts.O_NONBLOCK
        : 0;
    const writeStreamOpts =
      fsConsts &&
      typeof fsConsts.O_WRONLY === 'number' &&
      typeof fsConsts.O_CREAT === 'number' &&
      typeof fsConsts.O_TRUNC === 'number' &&
      typeof fsConsts.O_NOFOLLOW === 'number' &&
      fsConsts.O_NOFOLLOW !== 0
        ? { flags: fsConsts.O_WRONLY | fsConsts.O_CREAT | fsConsts.O_TRUNC | fsConsts.O_NOFOLLOW | nonBlockFlag }
        : undefined;
    const file = writeStreamOpts
      ? fsImpl.createWriteStream(destPath, writeStreamOpts)
      : fsImpl.createWriteStream(destPath);
    const cleanupAndReject = (err) => {
      if (settled) return;
      settled = true;
      currentResponse?.unpipe?.(file);
      currentResponse?.destroy?.();
      destroyReq();
      file.close();
      fsImpl.unlink(destPath, () => reject(err));
    };
    file.on('error', cleanupAndReject);
    try {
      req = httpsImpl.get(safeUrl, { headers: { 'User-Agent': 'BrusselsBigBikeCount/2.0' } }, (response) => {
        currentResponse = response;
        if (REDIRECT_STATUS_CODES.has(response.statusCode)) {
          const location = response.headers?.location;
          if (typeof location !== 'string' || !location.trim()) {
            response.resume?.();
            return cleanupAndReject(new Error(`Redirect HTTP ${response.statusCode} missing Location header for ${counterId}`));
          }
          if (redirectCount >= MAX_REDIRECTS) {
            response.resume?.();
            return cleanupAndReject(new Error(`Exceeded maximum redirect depth (${MAX_REDIRECTS}) for ${counterId}`));
          }
          let nextUrl;
          try {
            nextUrl = validateDownloadUrl(location, safeUrl);
          } catch (err) {
            response.resume?.();
            return cleanupAndReject(err);
          }
          if (settled) return;
          settled = true;
          response.resume?.();
          destroyReq();
          file.close();
          fsImpl.unlink(destPath, () => {
            downloadUrlToFile(nextUrl, destPath, counterId, httpsImpl, fsImpl, redirectCount + 1, deadlineMs).then(resolve).catch(reject);
          });
          return;
        }
        if (response.statusCode !== 200) {
          response.resume?.();
          return cleanupAndReject(new Error(`Failed with HTTP ${response.statusCode} for ${counterId}`));
        }
        const clValues = [];
        if (response.headers && typeof response.headers === 'object') {
          for (const headerKey of Object.keys(response.headers)) {
            if (headerKey.toLowerCase() !== 'content-length') continue;
            const rawVal = response.headers[headerKey];
            if (rawVal === undefined || rawVal === null) continue;
            const items = Array.isArray(rawVal) ? rawVal : [rawVal];
            for (const v of items) {
              clValues.push(typeof v === 'string' ? v.trim() : String(v ?? '').trim());
            }
          }
        }
        if (clValues.length > 0) {
          let parsedCl = null;
          for (const val of clValues) {
            if (!/^\d+$/.test(val)) {
              response.resume?.();
              return cleanupAndReject(new Error(`Invalid Content-Length header for ${counterId}: ${val}`));
            }
            const num = Number(val);
            if (!Number.isSafeInteger(num)) {
              response.resume?.();
              return cleanupAndReject(new Error(`Invalid Content-Length header for ${counterId}: ${val}`));
            }
            if (parsedCl !== null && parsedCl !== num) {
              response.resume?.();
              return cleanupAndReject(new Error(`Conflicting duplicate Content-Length headers for ${counterId}`));
            }
            if (num > MAX_RESPONSE_BYTES) {
              response.resume?.();
              return cleanupAndReject(new Error(`Download exceeded maximum allowed size (${MAX_RESPONSE_BYTES} bytes) for ${counterId}`));
            }
            parsedCl = num;
          }
        }
        response.on('data', (chunk) => {
          receivedBytes +=
            Buffer.isBuffer(chunk) || chunk instanceof Uint8Array
              ? chunk.byteLength
              : Buffer.byteLength(String(chunk ?? ''), 'utf8');
          if (receivedBytes > MAX_RESPONSE_BYTES) {
            cleanupAndReject(new Error(`Download exceeded maximum allowed size (${MAX_RESPONSE_BYTES} bytes) for ${counterId}`));
          }
        });
        response.on('error', cleanupAndReject);
        response.on('aborted', () => cleanupAndReject(new Error(`Response aborted before completion for ${counterId}`)));
        response.on('close', () => {
          if (!settled && response.complete === false) {
            cleanupAndReject(new Error(`Response closed before completion for ${counterId}`));
          }
        });
        response.pipe(file);
        file.on('finish', () => {
          if (settled) return;
          settled = true;
          file.close((closeErr) => {
            if (closeErr) {
              fsImpl.unlink(destPath, () => reject(closeErr));
            } else {
              resolve();
            }
          });
        });
      });
    } catch (err) {
      cleanupAndReject(err);
      return;
    }
    if (pendingDestroy) {
      req?.destroy?.();
    }
    if (!settled) {
      req?.setTimeout?.(Math.max(1, Math.min(REQUEST_TIMEOUT_MS, Math.ceil(remainingMs))), () => {
        cleanupAndReject(new Error(`Download request timed out for ${counterId}`));
      });
    }
    req?.on?.('error', cleanupAndReject);
  });
}

export async function downloadWebp(counterId, httpsImpl = https, fsImpl = fs, destDir = DEST_DIR) {
  if (typeof counterId !== 'string' || !VALID_COUNTER_ID_SET.has(counterId)) {
    throw new Error(`Invalid counterId: ${String(counterId)}`);
  }
  if (typeof destDir !== 'string' || !destDir.trim() || /[\x00-\x1f\x7f-\x9f]/.test(destDir)) {
    throw new Error('Invalid destination directory');
  }
  const resolvedDestDir = path.resolve(destDir);
  const destPath = path.resolve(resolvedDestDir, `${counterId}.webp`);
  const relPath = path.relative(resolvedDestDir, destPath);
  if (!relPath || relPath.startsWith('..') || path.isAbsolute(relPath)) {
    throw new Error(`Destination path escapes target directory for ${counterId}`);
  }
  const url = `https://johndoe.be/lab/bbc/images/${counterId}.webp`;
  return downloadUrlToFile(url, destPath, counterId, httpsImpl, fsImpl, 0);
}

async function runDownload() {
  console.log("Downloading original 960x640 WebP counter station pictures from johndoe.be/lab/bbc...");
  let failed = 0;
  for (const id of COUNTERS) {
    try {
      console.log(`Downloading ${id}.webp...`);
      await downloadWebp(id);
      console.log(`Saved ${id}.webp successfully.`);
    } catch (err) {
      failed++;
      console.error(`Failed to download ${id}.webp:`, err.message);
    }
  }
  if (failed > 0) {
    console.error(`Completed with ${failed} failed WebP counter station download(s).`);
    process.exitCode = 1;
    return;
  }
  console.log("All original WebP counter station pictures downloaded successfully.");
}

if (typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDownload();
}
