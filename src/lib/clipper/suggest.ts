export type EnergySample = {
  t: number;
  rms: number;
};

export type MoneyClip = {
  id: string;
  start: number;
  end: number;
  score: number;
  label: string;
  reasons: string[];
  hook: string;
  caption: string;
  focusX: number;
};

const WINDOW_LENGTHS = [22, 28, 34, 45];

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function scoreWindow(samples: EnergySample[], length: number) {
  const levels = samples.map(sample => sample.rms);
  const mean = average(levels);
  const deadAir =
    levels.filter(level => level < 0.12).length / Math.max(levels.length, 1);
  const start = samples[0]?.t ?? 0;
  const end = samples[samples.length - 1]?.t ?? start;
  const hook = average(
    samples.filter(sample => sample.t <= start + 1.8).map(sample => sample.rms)
  );
  const payoff = average(
    samples.filter(sample => sample.t >= end - 3).map(sample => sample.rms)
  );
  const middle = average(
    samples
      .filter(sample => sample.t > start + length * 0.25 && sample.t < end - 3)
      .map(sample => sample.rms)
  );
  const rise = payoff - middle;
  const lengthFit = 1 - Math.min(1, Math.abs(length - 30) / 28);

  const score = Math.round(
    Math.max(
      0,
      Math.min(
        100,
        mean * 34 +
          (1 - deadAir) * 28 +
          hook * 22 +
          Math.max(0, rise) * 18 +
          lengthFit * 12
      )
    )
  );

  const reasons: string[] = [];
  if (hook >= 0.45) reasons.push('Opens hot');
  if (deadAir <= 0.18) reasons.push('Little dead air');
  if (rise >= 0.08) reasons.push('Pays off at the end');
  if (length >= 24 && length <= 36) reasons.push('Retention length');
  if (reasons.length === 0) reasons.push('Usable stretch');

  const label =
    score >= 75 ? 'High earn' : score >= 55 ? 'Worth posting' : 'Test cut';

  return { score, reasons, label };
}

function overlaps(a: MoneyClip, start: number, end: number) {
  const gap = 6;
  return start < a.end + gap && end > a.start - gap;
}

export function suggestMoneyClips(
  samples: EnergySample[],
  duration: number
): MoneyClip[] {
  if (duration < 8 || samples.length < 4) {
    const end = Math.min(duration, 30);
    return [
      {
        id: 'clip-1',
        start: 0,
        end: Math.max(end, Math.min(duration, 8)),
        score: 40,
        label: 'Test cut',
        reasons: ['Full pass was too short to rank'],
        hook: 'Wait for this.',
        caption: '',
        focusX: 0.5,
      },
    ];
  }

  const peak = Math.max(...samples.map(sample => sample.rms), 0.0001);
  const normal = samples.map(sample => ({
    t: sample.t,
    rms: sample.rms / peak,
  }));

  const ranked: Array<Omit<MoneyClip, 'id' | 'hook' | 'caption' | 'focusX'>> =
    [];

  for (const length of WINDOW_LENGTHS) {
    if (length > duration) continue;
    for (let start = 0; start + length <= duration + 0.05; start += 2) {
      const end = Math.min(duration, start + length);
      const window = normal.filter(
        sample => sample.t >= start && sample.t <= end
      );
      if (window.length < 4) continue;
      const scored = scoreWindow(window, end - start);
      ranked.push({
        start,
        end,
        score: scored.score,
        label: scored.label,
        reasons: scored.reasons,
      });
    }
  }

  ranked.sort((a, b) => b.score - a.score || a.start - b.start);

  const picked: MoneyClip[] = [];
  for (const candidate of ranked) {
    if (picked.some(clip => overlaps(clip, candidate.start, candidate.end))) {
      continue;
    }
    picked.push({
      ...candidate,
      id: `clip-${picked.length + 1}`,
      hook: 'Wait for this.',
      caption: '',
      focusX: 0.5,
    });
    if (picked.length === 8) break;
  }

  return picked.sort((a, b) => a.start - b.start);
}

export function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const remain = Math.floor(safe % 60);
  return `${minutes}:${remain.toString().padStart(2, '0')}`;
}
