import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

describe('[BFBS-SINGLE-UTIL-R32] deploy.sh Script Offline Edge Tests', () => {
  const scriptPath = path.resolve(process.cwd(), 'deploy.sh');

  it('exists and is executable', () => {
    assert.equal(fs.existsSync(scriptPath), true);
    const stats = fs.statSync(scriptPath);
    // Check executable bit
    assert.equal((stats.mode & 0o111) !== 0, true);
  });

  it('displays usage instructions with --help and exits 0', () => {
    const result = spawnSync('bash', [scriptPath, '--help'], {
      encoding: 'utf-8',
    });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Usage: deploy\.sh/);
    assert.match(result.stdout, /FIREBASE_PROJECT_ID/);
  });

  it('displays usage instructions with -h and exits 0', () => {
    const result = spawnSync('bash', [scriptPath, '-h'], {
      encoding: 'utf-8',
    });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Usage: deploy\.sh/);
  });

  it('fails with non-zero exit code when project ID is missing', () => {
    const result = spawnSync('bash', [scriptPath], {
      encoding: 'utf-8',
      env: { ...process.env, FIREBASE_PROJECT_ID: '', GCP_PROJECT_ID: '' },
    });
    assert.notEqual(result.status, 0);
  });

  it('executes successfully in dry-run mode with valid project ID', () => {
    const result = spawnSync('bash', [scriptPath, '--dry-run'], {
      encoding: 'utf-8',
      env: {
        ...process.env,
        FIREBASE_PROJECT_ID: 'brussels-bike-test-project',
        DRY_RUN: 'true',
      },
    });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Brussels Big Bike Count Deployment/);
    assert.match(result.stdout, /brussels-bike-test-project/);
    assert.match(result.stdout, /\[dry-run\] npm run lint/);
    assert.match(result.stdout, /\[dry-run\] gcloud builds submit/);
    assert.match(result.stdout, /\[dry-run\] firebase deploy/);
    assert.match(result.stdout, /Dry-Run Complete/);
  });

  it('contains zero hardcoded private keys, secret values, or real user emails/PII', () => {
    const content = fs.readFileSync(scriptPath, 'utf-8');
    
    // Check for hardcoded private keys or passwords
    assert.equal(/PRIVATE KEY/i.test(content), false);
    assert.equal(/password\s*=\s*['"][^'"]+['"]/i.test(content), false);

    // Check for real human email addresses (excluding GCP service accounts)
    const userEmailRegex = /\b[A-Za-z0-9._%+-]+@(?!gserviceaccount\.com)[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/;
    assert.equal(userEmailRegex.test(content), false);
  });
});
