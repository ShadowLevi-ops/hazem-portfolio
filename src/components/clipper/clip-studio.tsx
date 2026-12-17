'use client';

import { useEffect, useRef, useState } from 'react';
import {
  formatClock,
  suggestMoneyClips,
  type MoneyClip,
} from '@/lib/clipper/suggest';
import { exportMoneyClip, paintFrame, scanEnergy } from '@/lib/clipper/media';

const SAMPLE_SRC = '/videos/23.mp4';

type Phase = 'idle' | 'scanning' | 'ready' | 'exporting';

export function ClipStudio() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<{
    context: AudioContext;
    analyser: AnalyserNode;
    preview: GainNode;
    record: GainNode;
    destination: MediaStreamAudioDestinationNode;
  } | null>(null);
  const scanAbort = useRef<AbortController | null>(null);

  const [fileName, setFileName] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [duration, setDuration] = useState(0);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState(
    'Drop a long video. Nothing is uploaded.'
  );
  const [clips, setClips] = useState<MoneyClip[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [quality, setQuality] = useState<720 | 1080>(720);
  const [playhead, setPlayhead] = useState(0);
  const [waveform, setWaveform] = useState<number[]>([]);

  const active = clips.find(clip => clip.id === activeId) ?? null;

  useEffect(() => {
    return () => {
      if (sourceUrl.startsWith('blob:')) URL.revokeObjectURL(sourceUrl);
      scanAbort.current?.abort();
    };
  }, [sourceUrl]);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = previewRef.current;
    if (!video || !canvas || !active) return;
    let frame = 0;
    const draw = () => {
      const ctx = canvas.getContext('2d');
      if (ctx)
        paintFrame(ctx, video, active, video.currentTime || active.start);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [active, sourceUrl]);

  const ensureAudio = async () => {
    const video = videoRef.current;
    if (!video) throw new Error('Video is not ready.');
    if (!audioRef.current) {
      const context = new AudioContext();
      const source = context.createMediaElementSource(video);
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      const preview = context.createGain();
      const record = context.createGain();
      const destination = context.createMediaStreamDestination();
      record.gain.value = 1;
      preview.gain.value = 1;
      source.connect(analyser);
      analyser.connect(preview);
      analyser.connect(record);
      preview.connect(context.destination);
      record.connect(destination);
      audioRef.current = { context, analyser, preview, record, destination };
    }
    if (audioRef.current.context.state === 'suspended') {
      await audioRef.current.context.resume();
    }
    return audioRef.current;
  };

  const loadSource = (url: string, name: string) => {
    scanAbort.current?.abort();
    setFileName(name);
    setSourceUrl(url);
    setClips([]);
    setActiveId(null);
    setChecked({});
    setWaveform([]);
    setPhase('idle');
    setProgress(0);
    setStatus('Video ready. Find the moments worth posting.');
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (sourceUrl.startsWith('blob:')) URL.revokeObjectURL(sourceUrl);
    loadSource(URL.createObjectURL(file), file.name);
  };

  const findClips = async () => {
    const video = videoRef.current;
    if (!video || !sourceUrl) return;
    const audio = await ensureAudio();
    audio.preview.gain.value = 0;
    scanAbort.current?.abort();
    const controller = new AbortController();
    scanAbort.current = controller;
    setPhase('scanning');
    setStatus('Listening for hooks, dead air, and payoffs…');
    setProgress(0);
    try {
      const samples = await scanEnergy(
        video,
        audio.analyser,
        controller.signal,
        setProgress
      );
      if (controller.signal.aborted) return;
      const next = suggestMoneyClips(samples, video.duration || duration);
      setWaveform(samples.map(sample => sample.rms));
      setClips(next);
      setActiveId(next[0]?.id ?? null);
      setChecked(
        Object.fromEntries(next.map(clip => [clip.id, clip.score >= 55]))
      );
      setPhase('ready');
      setStatus(
        next.length
          ? `${next.length} clips ranked by how likely they are to hold attention.`
          : 'No strong windows. Mark an in and out yourself.'
      );
      if (next[0]) {
        video.currentTime = next[0].start;
      }
    } catch (error) {
      setPhase('ready');
      setStatus(error instanceof Error ? error.message : 'Scan failed.');
    } finally {
      audio.preview.gain.value = 1;
      video.playbackRate = 1;
    }
  };

  const patchClip = (id: string, patch: Partial<MoneyClip>) => {
    setClips(current =>
      current.map(clip => (clip.id === id ? { ...clip, ...patch } : clip))
    );
  };

  const addManual = () => {
    const video = videoRef.current;
    const start = video?.currentTime ?? 0;
    const end = Math.min(duration || start + 28, start + 28);
    const clip: MoneyClip = {
      id: `manual-${Date.now()}`,
      start,
      end: Math.max(end, start + 8),
      score: 50,
      label: 'Manual',
      reasons: ['Marked by you'],
      hook: 'Wait for this.',
      caption: '',
      focusX: 0.5,
    };
    setClips(current => [...current, clip].sort((a, b) => a.start - b.start));
    setActiveId(clip.id);
    setChecked(current => ({ ...current, [clip.id]: true }));
    setPhase('ready');
  };

  const downloadClips = async () => {
    const video = videoRef.current;
    if (!video) return;
    const queue = clips.filter(clip => checked[clip.id]);
    if (queue.length === 0) {
      setStatus('Tick at least one clip to export.');
      return;
    }
    const audio = await ensureAudio();
    setPhase('exporting');
    for (let index = 0; index < queue.length; index += 1) {
      const clip = queue[index];
      if (!clip) continue;
      setStatus(`Exporting ${index + 1} of ${queue.length}`);
      const { blob, extension } = await exportMoneyClip(
        video,
        clip,
        audio.record,
        audio.preview,
        audio.destination,
        quality,
        ratio => setProgress((index + ratio) / queue.length)
      );
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `clipmint-${String(index + 1).padStart(2, '0')}-${formatClock(clip.start).replace(':', 'm')}s.${extension}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1500);
    }
    setPhase('ready');
    setProgress(1);
    setStatus('Downloads started. Post the ones with a real hook first.');
    video.playbackRate = 1;
  };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <div>
          <p className="text-[11px] tracking-[0.22em] text-amber-300 uppercase">
            Clipmint
          </p>
          <h1 className="text-lg font-semibold text-white">
            Long form to clips that earn
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-zinc-400">
            Export
            <select
              className="ml-2 rounded-md border border-white/10 bg-zinc-900 px-2 py-1 text-zinc-100"
              value={quality}
              onChange={event =>
                setQuality(Number(event.target.value) === 1080 ? 1080 : 720)
              }
            >
              <option value={720}>720 × 1280</option>
              <option value={1080}>1080 × 1920</option>
            </select>
          </label>
          <button
            type="button"
            className="rounded-full bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 disabled:opacity-40"
            disabled={
              !sourceUrl || phase === 'scanning' || phase === 'exporting'
            }
            onClick={downloadClips}
          >
            {phase === 'exporting' ? 'Exporting…' : 'Download clips'}
          </button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="border-white/10 lg:border-r">
          <div className="space-y-3 border-b border-white/10 p-4">
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.03] px-4 py-8 text-center">
              <span className="text-sm font-medium text-white">
                {fileName || 'Drop a long video'}
              </span>
              <span className="mt-1 text-xs text-zinc-400">
                Stays in this browser. MP4, MOV, WebM.
              </span>
              <input
                className="sr-only"
                type="file"
                accept="video/*"
                onChange={event => onFile(event.target.files?.[0])}
              />
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                className="flex-1 rounded-full border border-white/10 px-3 py-2 text-xs text-zinc-200"
                onClick={() => loadSource(SAMPLE_SRC, 'Sample long form')}
              >
                Load sample
              </button>
              <button
                type="button"
                className="flex-1 rounded-full bg-white px-3 py-2 text-xs font-semibold text-zinc-950 disabled:opacity-40"
                disabled={
                  !sourceUrl || phase === 'scanning' || phase === 'exporting'
                }
                onClick={findClips}
              >
                {phase === 'scanning' ? 'Finding…' : 'Find money clips'}
              </button>
            </div>
            <p className="text-xs leading-5 text-zinc-400">{status}</p>
            {(phase === 'scanning' || phase === 'exporting') && (
              <div className="h-1 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-amber-400"
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </div>
            )}
          </div>

          <div className="max-h-[50vh] space-y-2 overflow-y-auto p-3 lg:max-h-none">
            {clips.map((clip, index) => (
              <article
                key={clip.id}
                className={`rounded-2xl border p-3 ${
                  clip.id === activeId
                    ? 'border-amber-400/70 bg-amber-400/10'
                    : 'border-white/10 bg-white/[0.03]'
                }`}
              >
                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={Boolean(checked[clip.id])}
                    onChange={event =>
                      setChecked(current => ({
                        ...current,
                        [clip.id]: event.target.checked,
                      }))
                    }
                    aria-label={`Export clip ${index + 1}`}
                  />
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => {
                      setActiveId(clip.id);
                      const video = videoRef.current;
                      if (video) video.currentTime = clip.start;
                    }}
                  >
                    <span className="text-sm font-medium text-white">
                      Clip {index + 1} · {clip.score}
                    </span>
                    <span className="mt-0.5 block text-xs text-amber-200">
                      {clip.label} · {formatClock(clip.start)}–
                      {formatClock(clip.end)}
                    </span>
                    <span className="mt-1 block text-xs text-zinc-400">
                      {clip.reasons.join(' · ')}
                    </span>
                  </button>
                </div>
              </article>
            ))}
            {sourceUrl && (
              <button
                type="button"
                className="w-full rounded-full border border-white/10 px-3 py-2 text-xs text-zinc-300"
                onClick={addManual}
              >
                Mark a clip from the playhead
              </button>
            )}
          </div>
        </aside>

        <section className="flex flex-col gap-4 p-4 lg:p-6">
          <div className="flex flex-col items-center gap-4 lg:flex-row lg:items-start">
            <canvas
              ref={previewRef}
              width={540}
              height={960}
              className="aspect-[9/16] w-full max-w-[280px] rounded-[28px] bg-black shadow-2xl"
            />
            <div className="w-full max-w-md space-y-3">
              <video
                ref={videoRef}
                src={sourceUrl || undefined}
                className="pointer-events-none absolute h-px w-px opacity-0"
                playsInline
                preload="auto"
                onLoadedMetadata={event =>
                  setDuration(event.currentTarget.duration)
                }
                onTimeUpdate={event =>
                  setPlayhead(event.currentTarget.currentTime)
                }
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-zinc-950 disabled:opacity-40"
                  disabled={!sourceUrl}
                  onClick={() => {
                    const video = videoRef.current;
                    if (!video) return;
                    if (video.paused) void video.play();
                    else video.pause();
                  }}
                >
                  Play / pause
                </button>
                <span className="self-center text-xs text-zinc-400">
                  {formatClock(playhead)} / {formatClock(duration)}
                </span>
              </div>
              {active && (
                <>
                  <label className="block text-xs text-zinc-400">
                    Hook, first 2.5 seconds
                    <input
                      className="mt-1 w-full rounded-xl border border-white/10 bg-zinc-900 px-3 py-2 text-sm text-white"
                      value={active.hook}
                      onChange={event =>
                        patchClip(active.id, { hook: event.target.value })
                      }
                    />
                  </label>
                  <label className="block text-xs text-zinc-400">
                    Spoken caption
                    <textarea
                      className="mt-1 min-h-24 w-full rounded-xl border border-white/10 bg-zinc-900 px-3 py-2 text-sm text-white"
                      value={active.caption}
                      placeholder="Paste the line from this moment. Words reveal as the clip plays."
                      onChange={event =>
                        patchClip(active.id, { caption: event.target.value })
                      }
                    />
                  </label>
                  <label className="block text-xs text-zinc-400">
                    Framing, left to right
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      className="mt-2 w-full"
                      value={active.focusX}
                      onChange={event =>
                        patchClip(active.id, {
                          focusX: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-3 text-xs text-zinc-400">
                    <label>
                      In
                      <input
                        type="number"
                        min={0}
                        step={0.1}
                        className="mt-1 w-full rounded-xl border border-white/10 bg-zinc-900 px-3 py-2 text-sm text-white"
                        value={Number(active.start.toFixed(1))}
                        onChange={event =>
                          patchClip(active.id, {
                            start: Math.min(
                              active.end - 3,
                              Number(event.target.value)
                            ),
                          })
                        }
                      />
                    </label>
                    <label>
                      Out
                      <input
                        type="number"
                        min={0}
                        step={0.1}
                        className="mt-1 w-full rounded-xl border border-white/10 bg-zinc-900 px-3 py-2 text-sm text-white"
                        value={Number(active.end.toFixed(1))}
                        onChange={event =>
                          patchClip(active.id, {
                            end: Math.max(
                              active.start + 3,
                              Number(event.target.value)
                            ),
                          })
                        }
                      />
                    </label>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="relative h-16 overflow-hidden rounded-2xl bg-zinc-900">
            <div className="absolute inset-0 flex items-end gap-px px-2 py-2">
              {(waveform.length > 0
                ? waveform.filter(
                    (_, index) => index % Math.ceil(waveform.length / 96) === 0
                  )
                : [0.2]
              ).map((level, index, all) => (
                <span
                  key={`${index}-${level}`}
                  className="flex-1 rounded-sm bg-amber-300/80"
                  style={{
                    height: `${Math.max(8, Math.min(100, level * 240))}%`,
                    opacity: all.length === 1 ? 0.25 : 1,
                  }}
                />
              ))}
            </div>
            {duration > 0 &&
              clips.map(clip => (
                <button
                  key={`range-${clip.id}`}
                  type="button"
                  className={`absolute top-1 bottom-1 rounded-md border ${
                    clip.id === activeId
                      ? 'border-white bg-white/15'
                      : 'border-amber-300/40 bg-amber-300/10'
                  }`}
                  style={{
                    left: `${(clip.start / duration) * 100}%`,
                    width: `${((clip.end - clip.start) / duration) * 100}%`,
                  }}
                  onClick={() => setActiveId(clip.id)}
                  aria-label={`Select clip at ${formatClock(clip.start)}`}
                />
              ))}
            {duration > 0 && (
              <span
                className="absolute top-0 bottom-0 w-px bg-white"
                style={{ left: `${(playhead / duration) * 100}%` }}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
