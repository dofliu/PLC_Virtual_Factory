export interface WaveformSampleLike {
  t_s: number;
  values: Record<string, boolean | number | string>;
}

export type ChannelKind = 'bool' | 'num' | 'enum';
export type EdgeMode = 'any' | 'rising' | 'falling';

export interface NearestSampleResult<T extends WaveformSampleLike> {
  index: number;
  sample: T;
}

export interface EdgeMatch {
  index: number;
  t_s: number;
  description: string;
}

export interface CursorMeasurement {
  tA: number | null;
  tB: number | null;
  dt: number | null;
  absDt: number | null;
  freqHz: number | null;
  valA: boolean | number | string | null;
  valB: boolean | number | string | null;
  dy: number | null;
  slopePerSec: number | null;
  risingCount: number;
  fallingCount: number;
  highDutyPct: number | null;
  transitions: number;
}

export function findNearestSample<T extends WaveformSampleLike>(
  samples: readonly T[],
  targetT: number,
): NearestSampleResult<T> | null {
  if (samples.length === 0) return null;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t_s < targetT) lo = mid + 1;
    else hi = mid;
  }
  let best = lo;
  if (lo > 0 && Math.abs(samples[lo - 1].t_s - targetT) <= Math.abs(samples[lo].t_s - targetT)) {
    best = lo - 1;
  }
  return { index: best, sample: samples[best] };
}

export function findEdgeTimestamp(
  samples: readonly WaveformSampleLike[],
  channelName: string,
  kind: ChannelKind,
  fromTime: number | null,
  direction: -1 | 1,
  edgeMode: EdgeMode = 'any',
): EdgeMatch | null {
  if (samples.length < 2 || !channelName) return null;

  let midThreshold = 0;
  if (kind === 'num') {
    let minV = Infinity;
    let maxV = -Infinity;
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i].values[channelName];
      if (typeof v === 'number' && Number.isFinite(v)) {
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
    if (!Number.isFinite(minV) || Math.abs(maxV - minV) < 1e-6) return null;
    midThreshold = (minV + maxV) / 2;
  }

  const eps = 1e-4;
  const indices: number[] = [];
  if (direction === -1) {
    const ref = fromTime === null ? samples[samples.length - 1].t_s + eps : fromTime - eps;
    for (let i = samples.length - 1; i >= 1; i--) {
      if (samples[i].t_s <= ref) indices.push(i);
    }
  } else {
    const ref = fromTime === null ? samples[0].t_s - eps : fromTime + eps;
    for (let i = 1; i < samples.length; i++) {
      if (samples[i].t_s >= ref) indices.push(i);
    }
  }

  for (const i of indices) {
    const prevRaw = samples[i - 1].values[channelName];
    const curRaw = samples[i].values[channelName];
    if (prevRaw === undefined || curRaw === undefined) continue;

    if (kind === 'bool') {
      const prevB = Boolean(prevRaw);
      const curB = Boolean(curRaw);
      if (prevB === curB) continue;
      const isRising = !prevB && curB;
      if (edgeMode === 'rising' && !isRising) continue;
      if (edgeMode === 'falling' && isRising) continue;
      return {
        index: i,
        t_s: samples[i].t_s,
        description: isRising ? `${channelName} ↑ 0→1` : `${channelName} ↓ 1→0`,
      };
    }

    if (kind === 'enum') {
      const prevS = String(prevRaw);
      const curS = String(curRaw);
      if (prevS === curS) continue;
      return {
        index: i,
        t_s: samples[i].t_s,
        description: `${prevS.split(' ')[0]} → ${curS.split(' ')[0]}`,
      };
    }

    if (typeof prevRaw === 'number' && typeof curRaw === 'number') {
      const crossUp = prevRaw <= midThreshold && curRaw > midThreshold;
      const crossDown = prevRaw >= midThreshold && curRaw < midThreshold;
      if (edgeMode === 'rising' && !crossUp) continue;
      if (edgeMode === 'falling' && !crossDown) continue;
      if (edgeMode === 'any' && !crossUp && !crossDown) continue;
      return {
        index: i,
        t_s: samples[i].t_s,
        description: crossUp
          ? `${channelName} ↑ 越過 ${midThreshold.toFixed(1)}`
          : `${channelName} ↓ 越過 ${midThreshold.toFixed(1)}`,
      };
    }
  }
  return null;
}

export function computeCursorMeasurement(
  samples: readonly WaveformSampleLike[],
  channelName: string | null,
  kind: ChannelKind | null,
  tA: number | null,
  tB: number | null,
): CursorMeasurement {
  const resA = tA !== null ? findNearestSample(samples, tA) : null;
  const resB = tB !== null ? findNearestSample(samples, tB) : null;
  const resolvedTA = resA ? resA.sample.t_s : null;
  const resolvedTB = resB ? resB.sample.t_s : null;
  const valA = resA && channelName ? (resA.sample.values[channelName] ?? null) : null;
  const valB = resB && channelName ? (resB.sample.values[channelName] ?? null) : null;

  if (resolvedTA === null || resolvedTB === null || !resA || !resB) {
    return {
      tA: resolvedTA,
      tB: resolvedTB,
      dt: null,
      absDt: null,
      freqHz: null,
      valA,
      valB,
      dy: null,
      slopePerSec: null,
      risingCount: 0,
      fallingCount: 0,
      highDutyPct: null,
      transitions: 0,
    };
  }

  const dt = resolvedTB - resolvedTA;
  const absDt = Math.abs(dt);
  const freqHz = absDt > 1e-6 ? 1 / absDt : null;

  let dy: number | null = null;
  let slopePerSec: number | null = null;
  if (kind === 'num' && typeof valA === 'number' && typeof valB === 'number') {
    dy = valB - valA;
    slopePerSec = Math.abs(dt) > 1e-6 ? dy / dt : null;
  }

  const iLo = Math.min(resA.index, resB.index);
  const iHi = Math.max(resA.index, resB.index);
  let risingCount = 0;
  let fallingCount = 0;
  let transitions = 0;
  let highDur = 0;
  let spanDur = 0;

  if (channelName && iHi > iLo) {
    for (let i = iLo + 1; i <= iHi; i++) {
      const segDt = Math.max(0, samples[i].t_s - samples[i - 1].t_s);
      spanDur += segDt;
      const prev = samples[i - 1].values[channelName];
      const cur = samples[i].values[channelName];
      if (kind === 'bool') {
        const prevB = Boolean(prev);
        const curB = Boolean(cur);
        if (prevB) highDur += segDt;
        if (!prevB && curB) risingCount += 1;
        else if (prevB && !curB) fallingCount += 1;
      } else if (kind === 'enum') {
        if (String(prev) !== String(cur)) transitions += 1;
      }
    }
  }

  const highDutyPct = kind === 'bool' && spanDur > 1e-6 ? (highDur / spanDur) * 100 : null;

  return {
    tA: resolvedTA,
    tB: resolvedTB,
    dt,
    absDt,
    freqHz,
    valA,
    valB,
    dy,
    slopePerSec,
    risingCount,
    fallingCount,
    highDutyPct,
    transitions,
  };
}
