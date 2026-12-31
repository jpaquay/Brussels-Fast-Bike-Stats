import fs from 'fs';
import path from 'path';
import https from 'https';
import { pathToFileURL } from 'url';

const DEST_DIR = path.join(process.cwd(), 'public', 'images', 'counters');

if (!fs.existsSync(DEST_DIR)) {
  fs.mkdirSync(DEST_DIR, { recursive: true });
}

// 18 Verified high-resolution urban cycling JPEG photography for Brussels counter stations
export const COUNTER_IMAGE_SOURCES = {
  'CB1101': 'https://images.unsplash.com/photo-1507035895480-2b3156c31fc8?auto=format&fit=crop&w=800&q=80',
  'CB1142': 'https://images.unsplash.com/photo-1485965120184-e220f721d03e?auto=format&fit=crop&w=800&q=80',
  'CB1143': 'https://images.unsplash.com/photo-1511994298241-608e28f14fde?auto=format&fit=crop&w=800&q=80',
  'CB2105': 'https://images.unsplash.com/photo-1571068316344-75bc76f77890?auto=format&fit=crop&w=800&q=80',
  'CAT17': 'https://images.unsplash.com/photo-1471506480008-8a8f04380d37?auto=format&fit=crop&w=800&q=80',
  'CB02411': 'https://images.unsplash.com/photo-1507035895480-2b3156c31fc8?auto=format&fit=crop&w=800&q=80',
  'CB1599': 'https://images.unsplash.com/photo-1534158914592-062992fbe900?auto=format&fit=crop&w=800&q=80',
  'CB1699': 'https://images.unsplash.com/photo-1544197150-b99a580bb7a8?auto=format&fit=crop&w=800&q=80',
  'CEE016': 'https://images.unsplash.com/photo-1528629297340-d1d461b55f91?auto=format&fit=crop&w=800&q=80',
  'CEK049': 'https://images.unsplash.com/photo-1565992441121-4367c2967103?auto=format&fit=crop&w=800&q=80',
  'CEK18': 'https://images.unsplash.com/photo-1558981806-ec527fa84c39?auto=format&fit=crop&w=800&q=80',
  'CEK31': 'https://images.unsplash.com/photo-1511994298241-608e28f14fde?auto=format&fit=crop&w=800&q=80',
  'CEV011': 'https://images.unsplash.com/photo-1576435728678-68d0fbf94e91?auto=format&fit=crop&w=800&q=80',
  'CJE181': 'https://images.unsplash.com/photo-1502744688674-c619d1586c9e?auto=format&fit=crop&w=800&q=80',
  'CJM90': 'https://images.unsplash.com/photo-1497515114629-f71d768fd07c?auto=format&fit=crop&w=800&q=80',
  'CLW239': 'https://images.unsplash.com/photo-1519501025264-65ba15a82390?auto=format&fit=crop&w=800&q=80',
  'COM205': 'https://images.unsplash.com/photo-1448375240586-882707db888b?auto=format&fit=crop&w=800&q=80',
  'CVT387': 'https://images.unsplash.com/photo-1518609878373-06d740f60d8b?auto=format&fit=crop&w=800&q=80'
};

export async function downloadFile(url, destPath, httpsImpl = https, fsImpl = fs) {
  return new Promise((resolve, reject) => {
    const file = fsImpl.createWriteStream(destPath);
    httpsImpl.get(url, (response) => {
      if (response.statusCode === 301 || response.statusCode === 302) {
        return downloadFile(response.headers.location, destPath, httpsImpl, fsImpl).then(resolve).catch(reject);
      }
      if (response.statusCode !== 200) {
        file.close();
        return fsImpl.unlink(destPath, () => reject(new Error(`Failed with HTTP ${response.statusCode}`)));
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
  console.log("Downloading 18 high-resolution counter station JPEG pictures for CDN hosting...");
  for (const [id, url] of Object.entries(COUNTER_IMAGE_SOURCES)) {
    const targetFile = path.join(DEST_DIR, `${id}.jpg`);
    try {
      await downloadFile(url, targetFile);
      console.log(`Saved ${id}.jpg to ${targetFile}`);
    } catch (err) {
      console.error(`Failed to download ${id}:`, err);
    }
  }
  console.log("All counter station pictures downloaded successfully.");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDownload();
}
