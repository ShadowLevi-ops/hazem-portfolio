import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIDEOS_DIR = path.join(ROOT, 'public', 'videos');
const PREVIEWS_DIR = path.join(VIDEOS_DIR, 'previews');
const STILLS_DIR = path.join(VIDEOS_DIR, 'stills');

const PREVIEW_SECONDS = 8;
const PREVIEW_SHORT_SIDE = 540;
const PREVIEW_CRF = '30';
const STILL_POSITIONS = [0.12, 0.31, 0.5, 0.69, 0.88];

function parseArgs(argv) {
  const args = { force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--id') args.id = Number.parseInt(argv[++i], 10);
    else if (token === '--input') args.input = argv[++i];
    else if (token === '--force') args.force = true;
    else throw new Error(`Unknown argument: ${token}`);
  }
  return args;
}

function nextVideoId() {
  let maxId = 0;
  for (const name of readdirSync(VIDEOS_DIR)) {
    const match = name.match(/^(\d+)\.mp4$/i);
    if (match) maxId = Math.max(maxId, Number.parseInt(match[1], 10));
  }
  const dataPath = path.join(ROOT, 'src', 'data', 'portfolio-items.ts');
  if (existsSync(dataPath)) {
    const text = readFileSync(dataPath, 'utf8');
    for (const match of text.matchAll(/id:\s*'video-(\d+)'/g)) {
      maxId = Math.max(maxId, Number.parseInt(match[1], 10));
    }
  }
  return maxId + 1;
}

function probeVideo(file) {
  const out = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height',
      '-show_entries',
      'format=duration',
      '-of',
      'json',
      file,
    ],
    { encoding: 'utf8' }
  );
  const parsed = JSON.parse(out);
  const stream = parsed.streams?.[0];
  const duration = Number.parseFloat(parsed.format?.duration ?? '0');
  if (!stream?.width || !stream?.height || !Number.isFinite(duration)) {
    throw new Error(`Could not probe video metadata for ${file}`);
  }
  return { width: stream.width, height: stream.height, duration };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const id = Number.isInteger(args.id) && args.id > 0 ? args.id : nextVideoId();
  const targetVideo = path.join(VIDEOS_DIR, `${id}.mp4`);

  mkdirSync(VIDEOS_DIR, { recursive: true });
  mkdirSync(PREVIEWS_DIR, { recursive: true });
  mkdirSync(STILLS_DIR, { recursive: true });

  if (args.input) {
    const src = path.resolve(args.input);
    if (!existsSync(src)) throw new Error(`Input file not found: ${src}`);
    if (src !== targetVideo) {
      copyFileSync(src, targetVideo);
    }
  }

  if (!existsSync(targetVideo)) {
    throw new Error(
      `Source video not found at ${targetVideo}. Pass --input "C:/path/to/video.mp4" or place ${id}.mp4 in public/videos/.`
    );
  }

  const { width, height, duration } = probeVideo(targetVideo);
  const orientation = width > height ? 'horizontal' : 'vertical';
  const start = Math.max(0, Math.min(duration * 0.1, duration - PREVIEW_SECONDS));
  const scale = `scale='if(gt(iw,ih),-2,${PREVIEW_SHORT_SIDE})':'if(gt(iw,ih),${PREVIEW_SHORT_SIDE},-2)'`;

  const previewOut = path.join(PREVIEWS_DIR, `${id}.mp4`);
  if (args.force || !existsSync(previewOut)) {
    execFileSync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-ss',
      start.toFixed(2),
      '-t',
      String(PREVIEW_SECONDS),
      '-i',
      targetVideo,
      '-an',
      '-vf',
      `${scale},fps=30`,
      '-c:v',
      'libx264',
      '-preset',
      'slow',
      '-crf',
      PREVIEW_CRF,
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      previewOut,
    ]);
  }

  const thumbOut = path.join(VIDEOS_DIR, `VT-${id}.webp`);
  if (args.force || !existsSync(thumbOut)) {
    execFileSync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-ss',
      (duration * 0.12).toFixed(3),
      '-i',
      targetVideo,
      '-frames:v',
      '1',
      '-vf',
      "scale='min(iw,1080)':-2",
      '-c:v',
      'libwebp',
      '-quality',
      '82',
      thumbOut,
    ]);
  }

  const stillPaths = [];
  for (let i = 0; i < STILL_POSITIONS.length; i += 1) {
    const dest = path.join(STILLS_DIR, `${id}-${i + 1}.webp`);
    if (args.force || !existsSync(dest)) {
      execFileSync('ffmpeg', [
        '-y',
        '-v',
        'error',
        '-ss',
        (duration * STILL_POSITIONS[i]).toFixed(3),
        '-i',
        targetVideo,
        '-frames:v',
        '1',
        '-vf',
        "scale='min(iw,1080)':-2",
        '-c:v',
        'libwebp',
        '-quality',
        '80',
        dest,
      ]);
    }
    stillPaths.push(`/videos/stills/${id}-${i + 1}.webp`);
  }

  process.stdout.write(
    `${JSON.stringify(
      {
        portfolioId: `video-${id}`,
        numericId: id,
        mediaOrientation: orientation,
        width,
        height,
        duration: Number(duration.toFixed(2)),
        mediaUrl: `/videos/${id}.mp4`,
        previewMediaUrl: `/videos/previews/${id}.mp4`,
        thumbnailUrl: `/videos/VT-${id}.webp`,
        stills: stillPaths,
      },
      null,
      2
    )}\n`
  );
}

main();
