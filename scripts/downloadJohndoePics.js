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

export async function downloadWebp(counterId, httpsImpl = https, fsImpl = fs, destDir = DEST_DIR) {
  const url = `https://johndoe.be/lab/bbc/images/${counterId}.webp`;
  const destPath = path.join(destDir, `${counterId}.webp`);
  
  return new Promise((resolve, reject) => {
    const file = fsImpl.createWriteStream(destPath);
    httpsImpl.get(url, { headers: { 'User-Agent': 'BrusselsBigBikeCount/2.0' } }, (response) => {
      if (response.statusCode === 301 || response.statusCode === 302) {
        file.close();
        fsImpl.unlink(destPath, () => {});
        return downloadWebp(counterId, httpsImpl, fsImpl, destDir).then(resolve).catch(reject);
      }
      if (response.statusCode !== 200) {
        file.close();
        return fsImpl.unlink(destPath, () => reject(new Error(`Failed with HTTP ${response.statusCode} for ${counterId}`)));
      }
      response.pipe(file);
      file.on('finish', () => {
        file.close(resolve);
      });
    }).on('error', (err) => {
      file.close();
      fsImpl.unlink(destPath, () => reject(err));
    });
  });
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
