import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const EXPECTED_COUNTER_IDS = [
  'CAT17',
  'CB02411',
  'CB1101',
  'CB1142',
  'CB1143',
  'CB1599',
  'CB1699',
  'CB2105',
  'CEE016',
  'CEK049',
  'CEK18',
  'CEK31',
  'CEV011',
  'CJE181',
  'CJM90',
  'CLW239',
  'COM205',
  'CVT387',
] as const;

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.pdf',
  '.zip',
  '.gz',
]);

// Build secret regexes dynamically so this test file never triggers secret scanners.
const SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  {
    name: 'Google API key (AIza...)',
    regex: new RegExp(['AI', 'za[0-9A-Za-z_-]{35}'].join('')),
  },
  {
    name: 'Secret API key (sk-...)',
    regex: new RegExp(['(?<![A-Za-z0-9_-])s', 'k-(?:proj-|live-|test-)?[A-Za-z0-9]{20,}'].join('')),
  },
  {
    name: 'PEM Private Key',
    regex: new RegExp(['-----BEGIN ', '[A-Z ]*', 'PRIVATE KEY-----'].join('')),
  },
];

function listTrackedFiles(): string[] {
  try {
    const out = execFileSync('git', ['ls-files'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    const results: string[] = [];
    const skipDirs = new Set(['node_modules', 'dist', '.git']);
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (!skipDirs.has(entry.name)) {
            walk(path.join(dir, entry.name));
          }
        } else if (entry.isFile()) {
          results.push(path.relative(ROOT_DIR, path.join(dir, entry.name)));
        }
      }
    };
    walk(ROOT_DIR);
    return results;
  }
}

test('all 18 counter WebP assets exist under public/images/counters/ with valid WEBP headers', () => {
  const countersDir = path.join(ROOT_DIR, 'public', 'images', 'counters');
  assert.ok(fs.existsSync(countersDir), 'public/images/counters directory must exist');

  const webpFiles = fs
    .readdirSync(countersDir)
    .filter((f) => f.endsWith('.webp'))
    .sort();
  assert.equal(webpFiles.length, 18, `Expected 18 WebP counter assets, found ${webpFiles.length}`);

  for (const id of EXPECTED_COUNTER_IDS) {
    const filePath = path.join(countersDir, `${id}.webp`);
    assert.ok(fs.existsSync(filePath), `Missing counter WebP asset: ${id}.webp`);
    const buf = fs.readFileSync(filePath);
    assert.ok(buf.length > 12, `Counter WebP asset is empty or truncated: ${id}.webp`);
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', `${id}.webp missing RIFF header`);
    assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', `${id}.webp missing WEBP signature`);
  }
});

test('firebase.json CSP exists and forbids unsafe-eval', () => {
  const firebaseConfigPath = path.join(ROOT_DIR, 'firebase.json');
  const config = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
    hosting?: Array<{
      headers?: Array<{
        source?: string;
        headers?: Array<{ key: string; value: string }>;
      }>;
    }>;
  };

  const cspValues: string[] = [];
  for (const site of config.hosting ?? []) {
    for (const rule of site.headers ?? []) {
      for (const header of rule.headers ?? []) {
        if (header.key.toLowerCase() === 'content-security-policy') {
          cspValues.push(header.value);
        }
      }
    }
  }

  assert.ok(cspValues.length > 0, 'Expected at least one Content-Security-Policy header in firebase.json');
  for (const csp of cspValues) {
    assert.equal(
      /unsafe-eval/i.test(csp),
      false,
      `CSP must forbid unsafe-eval, got: ${csp}`,
    );
    assert.match(csp, /object-src\s+'none'/i, 'CSP should restrict object-src to none');
    assert.match(csp, /frame-ancestors\s+'none'/i, 'CSP should restrict frame-ancestors to none');
  }
});

test('zero hardcoded API keys or private keys in tracked source files', () => {
  const files = listTrackedFiles();
  assert.ok(files.length > 0, 'Expected tracked files in repository');

  const findings: string[] = [];
  for (const relPath of files) {
    if (relPath === 'package-lock.json') continue;
    const ext = path.extname(relPath).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) continue;

    const fullPath = path.join(ROOT_DIR, relPath);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) continue;

    const content = fs.readFileSync(fullPath, 'utf8');
    for (const { name, regex } of SECRET_PATTERNS) {
      if (regex.test(content)) {
        findings.push(`${relPath}: matched ${name}`);
      }
    }
  }

  assert.deepEqual(findings, [], `Hardcoded secrets detected:\n${findings.join('\n')}`);
});

test('public/manifest.webmanifest is valid JSON with icons and /hotspots + /analytics shortcuts', () => {
  const manifestPath = path.join(ROOT_DIR, 'public', 'manifest.webmanifest');
  assert.ok(fs.existsSync(manifestPath), 'public/manifest.webmanifest must exist');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    name?: string;
    short_name?: string;
    start_url?: string;
    display?: string;
    theme_color?: string;
    background_color?: string;
    icons?: Array<{ src?: string; sizes?: string; type?: string }>;
    shortcuts?: Array<{ name?: string; url?: string }>;
  };

  assert.ok(manifest.name && manifest.name.length > 0, 'manifest.name is required');
  assert.ok(manifest.short_name && manifest.short_name.length > 0, 'manifest.short_name is required');
  assert.equal(manifest.start_url, '/', 'manifest.start_url must be "/"');
  assert.equal(manifest.display, 'standalone', 'manifest.display must be "standalone"');
  assert.match(manifest.theme_color ?? '', /^#[0-9a-fA-F]{6}$/, 'manifest.theme_color must be hex color');
  assert.match(manifest.background_color ?? '', /^#[0-9a-fA-F]{6}$/, 'manifest.background_color must be hex color');

  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2, 'manifest.icons must have at least 2 icons');
  for (const icon of manifest.icons) {
    assert.ok(icon.src && icon.src.startsWith('/'), `icon.src must start with "/": ${icon.src}`);
    const iconDiskPath = path.join(ROOT_DIR, 'public', icon.src.replace(/^\//, ''));
    assert.ok(fs.existsSync(iconDiskPath), `Manifest icon missing on disk: ${icon.src}`);
  }

  assert.ok(Array.isArray(manifest.shortcuts), 'manifest.shortcuts must be an array');
  const shortcutUrls = new Set(manifest.shortcuts.map((s) => s.url));
  assert.ok(shortcutUrls.has('/hotspots'), 'manifest.shortcuts must include "/hotspots"');
  assert.ok(shortcutUrls.has('/analytics'), 'manifest.shortcuts must include "/analytics"');
});

test('public/sw.js has valid JS syntax, safe caching rules, and zero secrets', () => {
  const swPath = path.join(ROOT_DIR, 'public', 'sw.js');
  assert.ok(fs.existsSync(swPath), 'public/sw.js must exist');

  const swCode = fs.readFileSync(swPath, 'utf8');
  assert.doesNotThrow(
    () => new vm.Script(swCode, { filename: 'public/sw.js' }),
    'public/sw.js must parse as valid JavaScript',
  );

  // Verify required caching guardrails
  assert.match(swCode, /request\.method\s*!==\s*['"]GET['"]/, 'sw.js must skip non-GET requests');
  assert.match(swCode, /\/live/, 'sw.js must explicitly exclude /live');
  assert.match(swCode, /\/api\//, 'sw.js must handle GET /api/ requests');

  // Verify absence of credentials or secret patterns
  for (const { name, regex } of SECRET_PATTERNS) {
    assert.equal(regex.test(swCode), false, `public/sw.js must not contain ${name}`);
  }
  assert.equal(/Bearer\s+[A-Za-z0-9._-]{10,}/i.test(swCode), false, 'public/sw.js must not contain Bearer tokens');
  assert.equal(/GEMINI_API_KEY|ADMIN_API_TOKEN/.test(swCode), false, 'public/sw.js must not reference backend secrets');
});

test('index.html wires PWA manifest, theme-color, OpenGraph/Twitter tags, retains analytics, and drops maps-loader', () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  assert.match(html, /<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"\s*\/>/);
  assert.match(html, /<meta\s+name="theme-color"\s+content="#[0-9a-fA-F]{6}"\s*\/>/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /property="og:description"/);
  assert.match(html, /name="twitter:card"/);
  assert.match(html, /<script\s+src="\/nd-analytics\.js"\s+defer><\/script>/);
  assert.equal(/maps-loader\.js/i.test(html), false, 'index.html must not load /api/maps-loader.js');
});

test('deploy.sh enforces explicit --project, Artifact Registry, multisite target, and --dry-run', () => {
  const script = fs.readFileSync(path.join(ROOT_DIR, 'deploy.sh'), 'utf8');
  assert.equal(/gcloud\s+config\s+set\s+project/.test(script), false, 'deploy.sh must not mutate global gcloud project');
  assert.match(script, /--project="\$\{PROJECT_ID\}"/, 'deploy.sh must pass explicit --project flags');
  assert.match(script, /-docker\.pkg\.dev\/\$\{PROJECT_ID\}\/\$\{AR_REPO\}\/\$\{SERVICE_NAME\}/, 'deploy.sh must target regional Artifact Registry');
  assert.match(script, /hosting:\$\{SITE_ID\}/, 'deploy.sh must enforce Firebase multisite target hosting:${SITE_ID}');
  assert.match(script, /--dry-run/, 'deploy.sh must support --dry-run');
  assert.match(script, /trap\s+cleanup_firebaserc\s+EXIT/, 'deploy.sh must register an EXIT trap to restore .firebaserc');
});

test('.gitignore and .dockerignore exclude runtime aggregated-stats cache and temp files', () => {
  const gitignore = fs.readFileSync(path.join(ROOT_DIR, '.gitignore'), 'utf8');
  const dockerignore = fs.readFileSync(path.join(ROOT_DIR, '.dockerignore'), 'utf8');
  assert.match(gitignore, /^data\/history\/aggregated-stats-v2\.json$/m, '.gitignore must exclude data/history/aggregated-stats-v2.json');
  assert.match(gitignore, /^data\/history\/\*\.tmp\*$/m, '.gitignore must exclude data/history/*.tmp*');
  assert.match(dockerignore, /^data\/history\/aggregated-stats-v2\.json$/m, '.dockerignore must exclude data/history/aggregated-stats-v2.json');
  assert.match(dockerignore, /^data\/history\/\*\.tmp\*$/m, '.dockerignore must exclude data/history/*.tmp*');
});
