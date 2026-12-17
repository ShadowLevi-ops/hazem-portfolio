import { readdirSync, openSync, readSync, closeSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const videosDir = path.join(repoRoot, 'public', 'videos');

function collectMp4Files(dir) {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectMp4Files(fullPath));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.mp4')) {
      files.push(fullPath);
    }
  }

  return files;
}

const mp4Files = collectMp4Files(videosDir);
if (mp4Files.length === 0) {
  console.error('No .mp4 files found in public/videos.');
  process.exit(1);
}

const invalidFiles = [];
const buf = Buffer.alloc(LFS_POINTER_PREFIX.length);

for (const filePath of mp4Files) {
  const { size } = statSync(filePath);
  if (size === 0) {
    invalidFiles.push(`${path.relative(process.cwd(), filePath)} (empty file)`);
    continue;
  }

  const fd = openSync(filePath, 'r');
  try {
    const bytesRead = readSync(fd, buf, 0, buf.length, 0);
    const header = buf.subarray(0, bytesRead).toString('utf8');
    if (header.startsWith(LFS_POINTER_PREFIX)) {
      invalidFiles.push(
        `${path.relative(process.cwd(), filePath)} (unresolved Git LFS pointer)`
      );
    }
  } finally {
    closeSync(fd);
  }
}

if (invalidFiles.length > 0) {
  console.error(
    `Git LFS verification failed for ${invalidFiles.length} video asset(s):\n- ${invalidFiles.join('\n- ')}\nEnsure Git LFS is enabled in your Vercel project Git settings.`
  );
  process.exit(1);
}

console.log(`Verified ${mp4Files.length} .mp4 video assets (no LFS pointers).`);
