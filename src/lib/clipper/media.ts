import type { EnergySample, MoneyClip } from './suggest';

export async function scanEnergy(
  video: HTMLVideoElement,
  analyser: AnalyserNode,
  signal: AbortSignal,
  onProgress: (ratio: number) => void
): Promise<EnergySample[]> {
  const samples: EnergySample[] = [];
  const data = new Uint8Array(analyser.fftSize);
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  const previousRate = video.playbackRate;

  video.pause();
  video.currentTime = 0;
  await waitForSeek(video);
  video.playbackRate = 16;
  if (video.playbackRate < 8) video.playbackRate = 4;

  await video.play();

  await new Promise<void>(resolve => {
    const finish = () => {
      signal.removeEventListener('abort', finish);
      video.removeEventListener('ended', finish);
      resolve();
    };
    signal.addEventListener('abort', finish);
    video.addEventListener('ended', finish);
    const tick = () => {
      if (signal.aborted || video.ended || video.paused) {
        finish();
        return;
      }
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) {
        const value = ((data[i] ?? 128) - 128) / 128;
        sum += value * value;
      }
      const t = video.currentTime;
      const previous = samples[samples.length - 1];
      if (!previous || t - previous.t >= 0.2) {
        samples.push({ t, rms: Math.sqrt(sum / data.length) });
      }
      onProgress(duration > 0 ? Math.min(1, t / duration) : 0);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  video.pause();
  video.playbackRate = previousRate || 1;
  return samples;
}

export function waitForSeek(video: HTMLVideoElement): Promise<void> {
  if (!video.seeking && video.readyState >= 1) return Promise.resolve();
  return new Promise(resolve => {
    const done = () => {
      video.removeEventListener('seeked', done);
      resolve();
    };
    video.addEventListener('seeked', done);
  });
}

function cropSource(video: HTMLVideoElement, focusX: number) {
  const width = video.videoWidth || 1280;
  const height = video.videoHeight || 720;
  const target = 9 / 16;
  const aspect = width / height;

  if (aspect > target) {
    const sliceHeight = height;
    const sliceWidth = height * target;
    return {
      sx: (width - sliceWidth) * focusX,
      sy: 0,
      sw: sliceWidth,
      sh: sliceHeight,
    };
  }

  const sliceWidth = width;
  const sliceHeight = width / target;
  return {
    sx: 0,
    sy: Math.max(0, (height - sliceHeight) / 2),
    sw: sliceWidth,
    sh: sliceHeight,
  };
}

function wrapLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

export function paintFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  clip: MoneyClip,
  time: number
) {
  const { width, height } = ctx.canvas;
  const crop = cropSource(video, clip.focusX);
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, width, height);

  const local = time - clip.start;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  ctx.shadowColor = 'rgba(0,0,0,0.85)';
  ctx.shadowBlur = 18;

  if (clip.hook.trim() && local < 2.6) {
    ctx.font = `800 ${Math.round(width * 0.072)}px Inter, sans-serif`;
    const lines = wrapLine(ctx, clip.hook, width * 0.82);
    lines.forEach((line, index) => {
      ctx.fillText(line, width / 2, height * 0.16 + index * width * 0.086);
    });
  }

  if (clip.caption.trim()) {
    const words = clip.caption.trim().split(/\s+/);
    const span = Math.max(0.4, clip.end - clip.start - 0.3);
    const count = Math.max(
      1,
      Math.ceil((Math.max(0, local) / span) * words.length)
    );
    const spoken = words.slice(0, count).join(' ');
    ctx.font = `650 ${Math.round(width * 0.048)}px Inter, sans-serif`;
    const lines = wrapLine(ctx, spoken, width * 0.84);
    const barTop = height * 0.74;
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(
      width * 0.06,
      barTop - width * 0.03,
      width * 0.88,
      height * 0.18
    );
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#fff';
    lines.forEach((line, index) => {
      ctx.fillText(
        line,
        width / 2,
        barTop + width * 0.06 + index * width * 0.06
      );
    });
  }

  ctx.shadowBlur = 0;
}

function recorderMime() {
  const options = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  return (
    options.find(mime => MediaRecorder.isTypeSupported(mime)) ?? 'video/webm'
  );
}

export async function exportMoneyClip(
  video: HTMLVideoElement,
  clip: MoneyClip,
  recordGain: GainNode,
  previewGain: GainNode,
  destination: MediaStreamAudioDestinationNode,
  quality: 720 | 1080,
  onProgress: (ratio: number) => void
): Promise<{ blob: Blob; extension: string }> {
  const canvas = document.createElement('canvas');
  canvas.width = quality === 1080 ? 1080 : 720;
  canvas.height = quality === 1080 ? 1920 : 1280;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not start the exporter.');

  const previousGain = previewGain.gain.value;
  previewGain.gain.value = 0;
  recordGain.gain.value = 1;

  video.pause();
  video.playbackRate = 1;
  video.currentTime = clip.start;
  await waitForSeek(video);

  const canvasStream = canvas.captureStream(30);
  const mixed = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...destination.stream.getAudioTracks(),
  ]);
  const mimeType = recorderMime();
  const recorder = new MediaRecorder(mixed, {
    mimeType,
    videoBitsPerSecond: quality === 1080 ? 8_000_000 : 4_000_000,
    audioBitsPerSecond: 128_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = event => {
    if (event.data.size > 0) chunks.push(event.data);
  };

  const stopped = new Promise<void>(resolve => {
    recorder.onstop = () => resolve();
  });

  recorder.start(200);
  await video.play();

  await new Promise<void>(resolve => {
    const draw = () => {
      const time = video.currentTime;
      paintFrame(ctx, video, clip, time);
      const span = Math.max(0.1, clip.end - clip.start);
      onProgress(Math.min(1, (time - clip.start) / span));
      if (time >= clip.end - 0.04 || video.ended) {
        video.pause();
        resolve();
        return;
      }
      if ('requestVideoFrameCallback' in video) {
        video.requestVideoFrameCallback(() => draw());
      } else {
        requestAnimationFrame(draw);
      }
    };
    draw();
  });

  if (recorder.state !== 'inactive') recorder.stop();
  await stopped;
  canvasStream.getTracks().forEach(track => track.stop());
  previewGain.gain.value = previousGain;

  return {
    blob: new Blob(chunks, { type: mimeType }),
    extension: mimeType.includes('mp4') ? 'mp4' : 'webm',
  };
}
