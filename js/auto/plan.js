// Pure planning logic for automatic stat tracking (no DOM, unit tested).
//
// Pipeline:
//   1. On-device scan: sample the video every `step` seconds and measure how much each scoreboard
//      region changed since the previous sample. A changing game-clock region means live play;
//      a score region that changes and then holds steady means the score changed.
//   2. Claude reads the scoreboard crops at those change points (cheap: tiny images).
//   3. Claude watches only the live-play spans (plus the seconds before each of our score changes,
//      which covers free throws) and reports our team's actions.
//   4. reconcile.js merges both into proposed stat events for review.

// $ per million tokens (Anthropic first-party API, cached 2026-09-25).
export const MODELS = {
  'claude-opus-5-5': { label: 'Claude Opus 5.5 (most accurate)', input: 4, output: 20 },
  'claude-sonnet-5-5': { label: 'Claude Sonnet 5.5 (about half the cost)', input: 2, output: 10 },
};
export const DEFAULT_MODEL = 'claude-opus-5-5';

export const DEFAULT_AUTO_SETTINGS = {
  model: DEFAULT_MODEL,
  fps: 1, // frames per second of live play sent to Claude
  frameWidth: 1280, // frames are resized to this width before sending
  framesPerRequest: 16,
  contextFrames: 2, // frames repeated from the previous batch so plays spanning a boundary aren't lost
  concurrency: 3,
  budget: 15, // stop spending above this many dollars per game
};

export const DIFF_THRESHOLD = 6; // mean abs grayscale difference (0-255) that counts as "changed"

/** Approximate image tokens: (width * height) / 750, capped at the high-res model limit. */
export function imageTokens(w, h) {
  return Math.min(Math.ceil((w * h) / 750), 4784);
}

/**
 * Live-play spans from clock-region diffs. `diffs[i]` compares sample i with sample i-1.
 * Gaps of up to `maxGap` still samples are bridged (the clock can look identical across one
 * sample when the step and the display don't line up). Runs shorter than `minRun` samples are dropped.
 * Returns [{start, end}] in seconds.
 */
export function liveSpans(diffs, step = 1, { threshold = DIFF_THRESHOLD, maxGap = 2, minRun = 3 } = {}) {
  const spans = [];
  let runStart = null;
  let lastOn = null;
  for (let i = 0; i < diffs.length; i++) {
    if (diffs[i] > threshold) {
      if (runStart === null) runStart = i - 1 < 0 ? 0 : i - 1; // the change began in the previous sample
      lastOn = i;
    } else if (runStart !== null && i - lastOn > maxGap) {
      if (lastOn - runStart + 1 >= minRun) spans.push({ start: runStart * step, end: lastOn * step });
      runStart = null;
    }
  }
  if (runStart !== null && lastOn - runStart + 1 >= minRun) spans.push({ start: runStart * step, end: lastOn * step });
  return spans;
}

/**
 * Times at which a region changed and then held steady for `settle` samples (a new score shown).
 * Overlay animations flicker, so we wait for the region to stop changing before reading it.
 */
export function settledChanges(diffs, step = 1, { threshold = DIFF_THRESHOLD, settle = 2 } = {}) {
  const out = [];
  let changing = false;
  let stable = 0;
  for (let i = 1; i < diffs.length; i++) {
    if (diffs[i] > threshold) {
      changing = true;
      stable = 0;
    } else if (changing) {
      stable++;
      if (stable >= settle) {
        out.push((i - settle + 1) * step); // first steady sample after the change
        changing = false;
      }
    }
  }
  return out;
}

/** Union of overlapping/adjacent spans, clipped to [0, duration]. */
export function mergeSpans(spans, duration = Infinity, joinGap = 1) {
  const sorted = spans
    .map((s) => ({ start: Math.max(0, s.start), end: Math.min(duration, s.end) }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);
  const out = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end + joinGap) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/**
 * Spans of video Claude should watch.
 * With a scoreboard: live play (padded) plus the 20s before each of our score changes, so made
 * free throws and late scoreboard updates are covered. Without one: the whole video.
 */
export function watchSpans({ duration, live = [], ourScoreTimes = [], hasScoreboard = true, pad = 2, lead = 20 }) {
  if (!hasScoreboard) return [{ start: 0, end: duration }];
  return mergeSpans([
    ...live.map((s) => ({ start: s.start - pad, end: s.end + pad })),
    ...ourScoreTimes.map((t) => ({ start: t - lead, end: t + 2 })),
  ], duration);
}

/**
 * Split spans into request windows. Each window has `times` (frames to analyze) and
 * `context` (frames repeated from the end of the previous window in the same span).
 */
export function planWindows(spans, { fps = 1, framesPerRequest = 16, contextFrames = 2 } = {}) {
  const windows = [];
  const dt = 1 / fps;
  for (const span of spans) {
    const times = [];
    for (let t = span.start; t <= span.end + 1e-6; t += dt) times.push(Math.round(t * 10) / 10);
    for (let i = 0; i < times.length; i += framesPerRequest) {
      const chunk = times.slice(i, i + framesPerRequest);
      const context = i === 0 ? [] : times.slice(Math.max(0, i - contextFrames), i);
      windows.push({ id: `w${windows.length}`, start: chunk[0], end: chunk[chunk.length - 1], times: chunk, context });
    }
  }
  return windows;
}

/** Rough cost estimate in dollars for the play scan + scoreboard reads. */
export function estimateCost({ windows, readings = 0, model = DEFAULT_MODEL, frameWidth = 1280, aspect = 16 / 9 }) {
  const price = MODELS[model] || MODELS[DEFAULT_MODEL];
  const perFrame = imageTokens(frameWidth, Math.round(frameWidth / aspect));
  const frames = windows.reduce((n, w) => n + w.times.length + w.context.length, 0);
  const promptTokens = 1400; // instructions + roster + per-frame labels
  const outputPerWindow = 2500; // thinking + JSON
  const readRequests = Math.ceil(readings / 30);
  const inputTokens = frames * perFrame + windows.length * promptTokens + readRequests * (1500 + 1200);
  const outputTokens = windows.length * outputPerWindow + readRequests * 1500;
  const dollars = (inputTokens * price.input + outputTokens * price.output) / 1e6;
  return { frames, requests: windows.length + readRequests, inputTokens, outputTokens, dollars };
}

export function usageCost(usage, model) {
  const price = MODELS[model] || MODELS[DEFAULT_MODEL];
  if (!usage) return 0;
  const input = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) * 1.25 + (usage.cache_read_input_tokens || 0) * 0.1;
  return (input * price.input + (usage.output_tokens || 0) * price.output) / 1e6;
}
