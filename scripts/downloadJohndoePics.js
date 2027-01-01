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
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const VALID_COUNTER_ID_SET = new Set(COUNTERS);

function isDisallowedHost(hostname) {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    return true;
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (
    host === '::1' ||
    host === '::' ||
    host.startsWith('::ffff:') ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  ) {
    return true;
  }
  return false;
}

function validateDownloadUrl(rawUrl, baseUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || /[\x00-\x1f\x7f]/.test(rawUrl)) {
    throw new Error('Invalid download URL');
  }
  let parsed;
  try {
    parsed = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
  } catch {
    throw new Error(`Invalid download URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Refusing non-HTTPS download URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Refusing download URL with embedded credentials');
  }
  if (isDisallowedHost(parsed.hostname)) {
    throw new Error(`Refusing disallowed download host: ${parsed.hostname}`);
  }
  return parsed.toString();
}

function downloadUrlToFile(url, destPath, counterId, httpsImpl, fsImpl, redirectCount = 0) {
  if (redirectCount > MAX_REDIRECTS) {
    return Promise.reject(new Error(`Exceeded maximum redirect depth (${MAX_REDIRECTS}) for ${counterId}`));
  }
  let safeUrl;
  try {
    safeUrl = validateDownloadUrl(url);
  } catch (err) {
    return Promise.reject(err);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const file = fsImpl.createWriteStream(destPath);
    const cleanupAndReject = (err) => {
      if (settled) return;
      settled = true;
      file.close();
      fsImpl.unlink(destPath, () => reject(err));
    };
    file.on('error', cleanupAndReject);
    const req = httpsImpl.get(safeUrl, { headers: { 'User-Agent': 'BrusselsBigBikeCount/2.0' } }, (response) => {
      if (REDIRECT_STATUS_CODES.has(response.statusCode)) {
        const location = response.headers?.location;
        if (typeof location !== 'string' || !location.trim()) {
          response.resume?.();
          return cleanupAndReject(new Error(`Redirect HTTP ${response.statusCode} missing Location header for ${counterId}`));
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
        file.close();
        fsImpl.unlink(destPath, () => {
          downloadUrlToFile(nextUrl, destPath, counterId, httpsImpl, fsImpl, redirectCount + 1).then(resolve).catch(reject);
        });
        return;
      }
      if (response.statusCode !== 200) {
        response.resume?.();
        return cleanupAndReject(new Error(`Failed with HTTP ${response.statusCode} for ${counterId}`));
      }
      response.on('error', cleanupAndReject);
      response.pipe(file);
      file.on('finish', () => {
        if (settled) return;
        settled = true;
        file.close(resolve);
      });
    });
    req.on('error', cleanupAndReject);
  });
}

export async function downloadWebp(counterId, httpsImpl = https, fsImpl = fs, destDir = DEST_DIR) {
  if (typeof counterId !== 'string' || !VALID_COUNTER_ID_SET.has(counterId)) {
    throw new Error(`Invalid counterId: ${String(counterId)}`);
  }
  const resolvedDestDir = path.resolve(destDir);
  const destPath = path.resolve(resolvedDestDir, `${counterId}.webp`);
  if (!destPath.startsWith(resolvedDestDir + path.sep)) {
    throw new Error(`Destination path escapes target directory for ${counterId}`);
  }
  const url = `https://johndoe.be/lab/bbc/images/${counterId}.webp`;
  return downloadUrlToFile(url, destPath, counterId, httpsImpl, fsImpl, 0);
}

async function runDownload() {
  console.log("Downloading original 960x640 WebP counter station pictures from johndoe.be/lab/bbc...");
  for (const id of COUNTERS) {
    try {
      console.log(`Downloading ${id}.webp...`);
      await downloadWebp(id);
      console.log(`Saved ${id}.webp successfully.`);
    } catch (err) {
      console.error(`Failed to download ${id}.webp:`, err.message);
    }
  }
  console.log("All original WebP counter station pictures downloaded successfully.");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDownload();
}
