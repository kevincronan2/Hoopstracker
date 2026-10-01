// Automatic stat tracking from a game video: on-device scoreboard scan -> Claude play analysis -> review.

import { activeTeam, getGame, save, state, uid } from '../store.js';
import { esc, playerName, fmtVideoTime, toast } from '../util.js';
import { EVENT_TYPES, OPP, periodLabel, formatClock, jerseySort } from '../stats.js';
import {
  DEFAULT_AUTO_SETTINGS, MODELS, liveSpans, settledChanges, watchSpans, planWindows, estimateCost, usageCost,
} from '../auto/plan.js';
import { reconcile, cleanReadings, scoreChanges, AI_EVENT_TYPES, FLAG_TEXT } from '../auto/reconcile.js';
import { FrameGrabber, meanDiff, canvasToBase64 } from '../auto/frames.js';
import { getApiKey, readScoreboardMosaic, analyzeWindow } from '../auto/claude.js';

const REGIONS = [
  { key: 'our', label: 'Our score', color: '#2f9e44', required: true },
  { key: 'opp', label: 'Opponent score', color: '#c92a2a', required: true },
  { key: 'clock', label: 'Game clock', color: '#f08c00', required: false },
  { key: 'period', label: 'Period', color: '#1c7ed6', required: false },
];
const SCAN_STEP = 1; // seconds between on-device samples
const ROWS_PER_MOSAIC = 30;

// The chosen video file survives navigation within the session (it can't be persisted).
const session = { gameId: null, url: null, name: '', running: false, stop: false };

export function autoSettings() {
  return { ...DEFAULT_AUTO_SETTINGS, ...(state.settings.auto || {}) };
}

export function render(el, gameId) {
  const team = activeTeam();
  const game = getGame(gameId);
  if (!game || game.teamId !== team.id) {
    el.innerHTML = '<section class="card"><p>Game not found. <a href="#/games">Back to games</a></p></section>';
    return null;
  }
  if (session.gameId !== gameId) {
    if (session.url) URL.revokeObjectURL(session.url);
    Object.assign(session, { gameId, url: null, name: '', running: false, stop: false });
  }
  game.auto ??= {
    hasScoreboard: true,
    regions: { ...(state.settings.autoRegions || {}) },
    ourColor: '',
    oppColor: '',
  };
  const auto = game.auto;
  const cfg = autoSettings();
  let drawing = null; // region key being drawn
  let filter = 'review';

  el.innerHTML = `
    <section class="card">
      <div class="card-head">
        <div>
          <a href="#/games" class="back">← Games</a>
          <h1>Auto-track: ${esc(team.name)} ${game.location === 'away' ? '@' : 'vs'} ${esc(game.opponent)}</h1>
          <p class="muted">Claude watches the game video and charts your team's stats. You review anything it isn't sure about, then add the stats to the box score.</p>
        </div>
        <div class="actions">
          <a class="btn" href="#/game/${game.id}/track">Manual tracker</a>
          <a class="btn" href="#/game/${game.id}/box">Box score / Export →</a>
        </div>
      </div>
      <ol class="auto-steps">
        <li data-step="video"><b>1. Video</b></li>
        <li data-step="setup"><b>2. Scoreboard &amp; colors</b></li>
        <li data-step="scan"><b>3. Scan</b> <span class="muted">(free)</span></li>
        <li data-step="ai"><b>4. AI analysis</b></li>
        <li data-step="review"><b>5. Review &amp; add</b></li>
      </ol>
    </section>

    <section class="card" id="sec-video">
      <h2>1. Game video</h2>
      <p class="hint">Use a recording of the full game: a download, a screen recording, or the recording made from the
      tracker's <b>Capture NFHS tab</b> mode. Claude can't open NFHS Network links itself.</p>
      <div class="actions">
        <label class="btn primary">Choose video file<input type="file" accept="video/*" id="file" hidden /></label>
        <span id="file-info" class="muted small"></span>
      </div>
      <div class="stage" id="stage" hidden>
        <video id="video" controls playsinline></video>
        <canvas id="overlay"></canvas>
      </div>
    </section>

    <section class="card" id="sec-setup">
      <h2>2. Scoreboard &amp; jersey colors</h2>
      <label class="check"><input type="checkbox" id="has-sb" ${auto.hasScoreboard ? 'checked' : ''} />
        This broadcast shows a scoreboard on screen <span class="muted">(recommended: makes points exact and cuts AI cost by skipping dead time)</span></label>
      <div id="region-tools">
        <p class="hint">Pause the video on a frame where the scoreboard is visible, pick a box below, then drag a rectangle tightly around it on the video.</p>
        <div class="actions">
          ${REGIONS.map((r) => `<button class="btn sm region-btn" data-region="${r.key}" style="--rc:${r.color}">
            <span class="dot"></span>${r.label}${r.required ? '' : ' <span class="muted">(optional)</span>'} <span class="ok" data-ok="${r.key}"></span></button>`).join('')}
        </div>
      </div>
      <div class="row">
        <label>Our jersey color<input id="our-color" value="${esc(auto.ourColor)}" placeholder="white with blue numbers" /></label>
        <label>${esc(game.opponent)} jersey color<input id="opp-color" value="${esc(auto.oppColor)}" placeholder="dark green" /></label>
      </div>
    </section>

    <section class="card" id="sec-scan">
      <h2>3. Scan the video <span class="muted small">(runs on this computer, free)</span></h2>
      <p class="hint">Steps through the video once to find when the clock is running and when the score changes,
      so Claude only has to watch live play.</p>
      <div class="actions">
        <button class="btn primary" id="scan-btn">Scan video</button>
        <span id="scan-info" class="muted small"></span>
      </div>
      <progress id="scan-prog" max="1" value="0" hidden></progress>
    </section>

    <section class="card" id="sec-ai">
      <h2>4. AI analysis</h2>
      <div id="ai-plan"></div>
      <div class="actions">
        <button class="btn primary" id="ai-btn">Run AI analysis</button>
        <button class="btn" id="ai-stop" hidden>Pause</button>
        <span id="ai-info" class="muted small"></span>
      </div>
      <progress id="ai-prog" max="1" value="0" hidden></progress>
      <ul id="ai-errors" class="warnings" hidden></ul>
    </section>

    <section class="card" id="sec-review">
      <h2>5. Review &amp; add to box score</h2>
      <div id="review"></div>
    </section>`;

  const $ = (s) => el.querySelector(s);
  const video = $('#video');
  const overlay = $('#overlay');
  if (session.url) attachVideo();
  refresh();

  // ---- Status -----------------------------------------------------------------------------

  function refresh() {
    const regionsOk = !auto.hasScoreboard || REGIONS.every((r) => !r.required || auto.regions[r.key]);
    const done = {
      video: !!session.url || !!auto.videoName,
      setup: regionsOk && auto.ourColor,
      scan: !!auto.scan,
      ai: auto.windows?.length && auto.windows.every((w) => w.status === 'done'),
      review: auto.appliedAt,
    };
    el.querySelectorAll('[data-step]').forEach((li) => li.classList.toggle('done', !!done[li.dataset.step]));
    $('#file-info').textContent = session.url
      ? `${session.name} · ${fmtVideoTime(auto.duration)}`
      : auto.videoName ? `Previously used: ${auto.videoName} (choose it again to scan, analyze or watch clips)` : '';
    $('#region-tools').hidden = !auto.hasScoreboard;
    for (const r of REGIONS) {
      $(`[data-ok="${r.key}"]`).textContent = auto.regions[r.key] ? '✓' : '';
      el.querySelector(`[data-region="${r.key}"]`).classList.toggle('active', drawing === r.key);
    }
    drawOverlay();

    $('#scan-btn').disabled = !session.url || session.running || !regionsOk;
    $('#scan-info').textContent = auto.scan ? scanSummary() : !regionsOk ? 'Mark the score boxes first.' : '';
    renderPlan();
    renderReview();
  }

  function scanSummary() {
    const s = auto.scan;
    const live = s.live.reduce((n, sp) => n + sp.end - sp.start, 0);
    return auto.hasScoreboard
      ? `Found ${fmtVideoTime(live)} of running clock${s.hasClock ? '' : ' (no clock box, so all video counts as live)'} and ${s.candidates.length} scoreboard moments to read.`
      : 'No scoreboard: Claude will watch the whole video.';
  }

  function plan() {
    if (!auto.scan) return null;
    const { readings } = cleanReadings(auto.readings || []);
    const ourScoreTimes = scoreChanges(readings).filter((c) => c.team === 'us').map((c) => c.t);
    const spans = watchSpans({
      duration: auto.duration, live: auto.scan.live, ourScoreTimes, hasScoreboard: auto.hasScoreboard,
    });
    const windows = planWindows(spans, cfg);
    const pendingReads = auto.hasScoreboard && !auto.readings ? auto.scan.candidates.length : 0;
    const est = estimateCost({ windows, readings: pendingReads, model: cfg.model, frameWidth: cfg.frameWidth, aspect: auto.aspect || 16 / 9 });
    return { windows, est };
  }

  function renderPlan() {
    const p = plan();
    const box = $('#ai-plan');
    const errors = (auto.windows || []).filter((w) => w.status === 'error');
    $('#ai-errors').hidden = !errors.length;
    $('#ai-errors').innerHTML = errors.slice(0, 5).map((w) => `<li>${fmtVideoTime(w.start)}–${fmtVideoTime(w.end)}: ${esc(w.error)}</li>`).join('')
      + (errors.length > 5 ? `<li>…and ${errors.length - 5} more</li>` : '');
    const hasKey = !!getApiKey();
    $('#ai-btn').disabled = !p || !session.url || session.running || !hasKey || !auto.ourColor;
    $('#ai-stop').hidden = !session.running;
    const doneW = (auto.windows || []).filter((w) => w.status === 'done').length;
    $('#ai-btn').textContent = auto.windows?.length && doneW < auto.windows.length && doneW > 0 ? 'Resume AI analysis' : auto.windows?.length && doneW === auto.windows.length ? 'Re-run AI analysis' : 'Run AI analysis';
    if (!p) {
      box.innerHTML = '<p class="hint">Scan the video first.</p>';
      return;
    }
    const watched = Math.min(auto.duration, p.windows.reduce((n, w) => n + w.times.length, 0) / cfg.fps);
    const finished = auto.windows?.length && auto.windows.every((w) => w.status === 'done');
    box.innerHTML = `
      <table class="grid kv">
        <tr><th class="left">Model</th><td class="left">${esc(MODELS[cfg.model]?.label || cfg.model)} <a href="#/settings" class="small">change</a></td></tr>
        <tr><th class="left">Video Claude will watch</th><td class="left">${fmtVideoTime(watched)} of ${fmtVideoTime(auto.duration)} · ${p.est.frames} frames at ${cfg.fps}/s · ${p.est.requests} requests</td></tr>
        <tr><th class="left">${finished ? 'Cost to re-run' : 'Estimated cost'}</th><td class="left"><b>≈ $${p.est.dollars.toFixed(2)}</b> <span class="muted">(budget cap $${cfg.budget}; spent so far $${(auto.spent || 0).toFixed(2)})</span></td></tr>
      </table>
      ${!hasKey ? '<p class="warn">Add your Anthropic API key in <a href="#/settings">Settings</a> to run the analysis.</p>' : ''}
      ${!auto.ourColor ? '<p class="warn">Enter your team\'s jersey color in step 2 so Claude knows which players are yours.</p>' : ''}
      <p class="hint">Costs are billed to your Anthropic account. The estimate is approximate; the actual amount spent is shown as it runs.
      Progress is saved after every batch, so you can pause and resume without paying twice.</p>`;
  }

  // ---- Video & regions ---------------------------------------------------------------------

  $('#file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (auto.videoName && auto.videoName !== f.name && auto.scan
      && !confirm(`This game was scanned with "${auto.videoName}". Use "${f.name}" instead? Previous scan and AI results will be cleared.`)) return;
    if (auto.videoName && auto.videoName !== f.name) clearResults();
    if (session.url) URL.revokeObjectURL(session.url);
    session.url = URL.createObjectURL(f);
    session.name = f.name;
    auto.videoName = f.name;
    attachVideo();
    const g = await new FrameGrabber(session.url).ready();
    auto.duration = g.duration;
    auto.aspect = g.width / g.height;
    g.destroy();
    save();
    refresh();
  };

  function attachVideo() {
    $('#stage').hidden = false;
    if (video.src !== session.url) video.src = session.url;
    video.onloadedmetadata = drawOverlay;
    new ResizeObserver(drawOverlay).observe(video);
  }

  function videoBox() {
    // The displayed picture inside the <video> element (letterboxing excluded).
    const r = video.getBoundingClientRect();
    const vw = video.videoWidth || 16;
    const vh = video.videoHeight || 9;
    const scale = Math.min(r.width / vw, r.height / vh);
    const w = vw * scale;
    const h = vh * scale;
    return { x: (r.width - w) / 2, y: (r.height - h) / 2, w, h, rw: r.width, rh: r.height };
  }

  function drawOverlay() {
    if (!session.url) return;
    const b = videoBox();
    overlay.width = b.rw;
    overlay.height = b.rh;
    // Native controls would sit on top of a bottom scoreboard, so hide them while drawing a box.
    video.controls = !drawing;
    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!auto.hasScoreboard) return;
    for (const r of REGIONS) {
      const reg = auto.regions[r.key];
      if (!reg) continue;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 2;
      ctx.strokeRect(b.x + reg.x * b.w, b.y + reg.y * b.h, reg.w * b.w, reg.h * b.h);
      ctx.fillStyle = r.color;
      ctx.font = '12px system-ui';
      ctx.fillText(r.label, b.x + reg.x * b.w, b.y + reg.y * b.h - 3);
    }
    overlay.style.pointerEvents = drawing ? 'auto' : 'none';
    overlay.style.cursor = drawing ? 'crosshair' : 'default';
  }

  el.querySelectorAll('[data-region]').forEach((btn) => {
    btn.onclick = () => {
      if (!session.url) return toast('Choose the video file first.', 'warn');
      drawing = drawing === btn.dataset.region ? null : btn.dataset.region;
      video.pause();
      refresh();
    };
  });

  let dragStart = null;
  overlay.addEventListener('pointerdown', (e) => {
    if (!drawing) return;
    const r = overlay.getBoundingClientRect();
    dragStart = { x: e.clientX - r.left, y: e.clientY - r.top };
    overlay.setPointerCapture(e.pointerId);
  });
  overlay.addEventListener('pointermove', (e) => {
    if (!dragStart) return;
    const r = overlay.getBoundingClientRect();
    const cur = { x: e.clientX - r.left, y: e.clientY - r.top };
    drawOverlay();
    const ctx = overlay.getContext('2d');
    ctx.strokeStyle = REGIONS.find((x) => x.key === drawing).color;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(dragStart.x, dragStart.y, cur.x - dragStart.x, cur.y - dragStart.y);
    ctx.setLineDash([]);
  });
  overlay.addEventListener('pointerup', (e) => {
    if (!dragStart) return;
    const r = overlay.getBoundingClientRect();
    const end = { x: e.clientX - r.left, y: e.clientY - r.top };
    const b = videoBox();
    const nx = (v) => Math.min(1, Math.max(0, (v - b.x) / b.w));
    const ny = (v) => Math.min(1, Math.max(0, (v - b.y) / b.h));
    const reg = {
      x: nx(Math.min(dragStart.x, end.x)), y: ny(Math.min(dragStart.y, end.y)),
      w: Math.abs(nx(end.x) - nx(dragStart.x)), h: Math.abs(ny(end.y) - ny(dragStart.y)),
    };
    dragStart = null;
    if (reg.w > 0.005 && reg.h > 0.005) {
      auto.regions[drawing] = reg;
      state.settings.autoRegions = { ...auto.regions }; // same broadcast layout next game
      if (auto.scan) toast('Boxes changed: scan again to use them.', 'warn');
      drawing = null;
      save();
    }
    refresh();
  });

  $('#has-sb').onchange = (e) => {
    auto.hasScoreboard = e.target.checked;
    save();
    refresh();
  };
  $('#our-color').onchange = (e) => { auto.ourColor = e.target.value.trim(); save(); refresh(); };
  $('#opp-color').onchange = (e) => { auto.oppColor = e.target.value.trim(); save(); refresh(); };

  // ---- Step 3: on-device scan ----------------------------------------------------------------

  $('#scan-btn').onclick = async () => {
    if (auto.windows?.some((w) => w.status === 'done')
      && !confirm('Scanning again clears the AI results for this game (you would pay for them again). Continue?')) return;
    clearResults();
    session.running = true;
    session.stop = false;
    refresh();
    const prog = $('#scan-prog');
    prog.hidden = false;
    const g = await new FrameGrabber(session.url).ready();
    try {
      const keys = auto.hasScoreboard ? REGIONS.map((r) => r.key).filter((k) => auto.regions[k]) : [];
      const diffs = Object.fromEntries(keys.map((k) => [k, []]));
      const prev = {};
      const n = Math.floor(g.duration / SCAN_STEP);
      const started = performance.now();
      for (let i = 0; i <= n && keys.length; i++) {
        if (session.stop) throw new Error('Scan stopped.');
        await g.seek(i * SCAN_STEP);
        for (const k of keys) {
          const sig = g.signature(auto.regions[k]);
          diffs[k].push(Math.round(meanDiff(sig, prev[k])));
          prev[k] = sig;
        }
        if (i % 10 === 0) {
          prog.value = i / n;
          const rate = (performance.now() - started) / (i + 1);
          $('#scan-info').textContent = `Scanning ${fmtVideoTime(i * SCAN_STEP)} / ${fmtVideoTime(g.duration)} · about ${Math.ceil(((n - i) * rate) / 60000)} min left`;
        }
      }
      const hasClock = !!diffs.clock;
      const live = !auto.hasScoreboard ? [] : hasClock ? liveSpans(diffs.clock, SCAN_STEP) : [{ start: 0, end: g.duration }];
      const changeTimes = ['our', 'opp', 'period'].filter((k) => diffs[k]).flatMap((k) => settledChanges(diffs[k], SCAN_STEP));
      // Also read the scoreboard at the start, the end, and every 2 minutes as checkpoints.
      for (let t = 0; t < g.duration; t += 120) changeTimes.push(t);
      changeTimes.push(Math.max(0, g.duration - 1));
      const candidates = [...new Set(changeTimes.map((t) => Math.round(t)))].sort((a, b) => a - b)
        .filter((t, i, arr) => i === 0 || t - arr[i - 1] >= 2);
      auto.scan = { step: SCAN_STEP, live, candidates, hasClock };
      save();
      toast('Scan complete.');
    } catch (err) {
      toast(err.message, 'warn');
    } finally {
      g.destroy();
      session.running = false;
      prog.hidden = true;
      refresh();
    }
  };

  function clearResults() {
    delete auto.scan;
    delete auto.readings;
    delete auto.windows;
    delete auto.proposals;
    delete auto.warnings;
  }

  // ---- Step 4: Claude ----------------------------------------------------------------------

  $('#ai-stop').onclick = () => {
    session.stop = true;
    $('#ai-info').textContent = 'Pausing after the current batches finish…';
  };

  $('#ai-btn').onclick = async () => {
    const p = plan();
    if (!p) return;
    const allDone = auto.windows?.length && auto.windows.every((w) => w.status === 'done');
    if (allDone && !confirm(`Re-run the whole analysis (≈ $${p.est.dollars.toFixed(2)} more)?`)) return;
    if (allDone) {
      delete auto.windows;
      delete auto.readings;
    }
    if (!auto.windows && !confirm(`Run AI analysis? Estimated cost ≈ $${p.est.dollars.toFixed(2)} on your Anthropic account (cap $${cfg.budget}).`)) return;
    session.running = true;
    session.stop = false;
    refresh();
    const g = await new FrameGrabber(session.url).ready();
    try {
      if (auto.hasScoreboard && !auto.readings) await readScoreboards(g);
      if (!auto.windows) {
        auto.windows = plan().windows.map((w) => ({ ...w, status: 'todo', events: [] }));
        save();
      }
      await runWindows(g);
    } catch (err) {
      toast(err.message, 'warn');
    } finally {
      g.destroy();
      session.running = false;
      $('#ai-prog').hidden = true;
      buildProposals();
      refresh();
    }
  };

  async function readScoreboards(g) {
    const times = auto.scan.candidates;
    const cols = REGIONS.filter((r) => auto.regions[r.key]);
    const readings = [];
    $('#ai-info').textContent = 'Reading the scoreboard…';
    for (let i = 0; i < times.length; i += ROWS_PER_MOSAIC) {
      if (session.stop) throw new Error('Paused.');
      const chunk = times.slice(i, i + ROWS_PER_MOSAIC);
      const rowH = 40;
      const gap = 6;
      const c = document.createElement('canvas');
      c.width = 900;
      c.height = chunk.length * (rowH + gap) + gap;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      let maxX = 0;
      for (let r = 0; r < chunk.length; r++) {
        await g.seek(chunk[r]);
        const y = gap + r * (rowH + gap);
        ctx.fillStyle = '#000';
        ctx.font = 'bold 22px sans-serif';
        ctx.fillText(String(r + 1), 6, y + 28);
        let x = 50;
        for (const col of cols) {
          x += g.drawRegion(ctx, auto.regions[col.key], x, y, rowH) + 14;
        }
        maxX = Math.max(maxX, x);
      }
      const trimmed = document.createElement('canvas');
      trimmed.width = Math.min(c.width, maxX);
      trimmed.height = c.height;
      trimmed.getContext('2d').drawImage(c, 0, 0);
      const { data, usage } = await readScoreboardMosaic({
        model: cfg.model, image: await canvasToBase64(trimmed, 0.9), rows: chunk.length, columns: cols.map((x) => x.label.toUpperCase()),
      });
      addSpend(usage);
      for (const rd of data.readings) {
        const t = chunk[rd.row - 1];
        if (t !== undefined) readings.push({ ...rd, t });
      }
    }
    auto.readings = readings;
    save();
  }

  async function runWindows(g) {
    const todo = auto.windows.filter((w) => w.status !== 'done');
    const total = auto.windows.length;
    const prog = $('#ai-prog');
    prog.hidden = false;
    const { readings } = cleanReadings(auto.readings || []);
    const changes = scoreChanges(readings);
    const roster = team.players.filter((p) => p.active !== false).sort(jerseySort);
    const inflight = new Set();
    let failed = 0;
    const progress = () => {
      const done = auto.windows.filter((w) => w.status === 'done').length;
      prog.value = done / total;
      $('#ai-info').textContent = `${done} / ${total} batches · spent $${(auto.spent || 0).toFixed(2)}${failed ? ` · ${failed} failed` : ''}`;
    };
    progress();
    for (const w of todo) {
      if (session.stop) break;
      if ((auto.spent || 0) >= cfg.budget) {
        toast(`Stopped at the $${cfg.budget} budget cap (Settings).`, 'warn');
        break;
      }
      while (inflight.size >= cfg.concurrency) await Promise.race(inflight);
      const frames = [];
      for (const t of [...w.context, ...w.times]) {
        await g.seek(t);
        frames.push({ t, context: w.context.includes(t), image: await g.jpeg(cfg.frameWidth) });
      }
      const ctx = {
        teamName: team.name, opponent: game.opponent, ourColor: auto.ourColor, oppColor: auto.oppColor, roster,
        scoreChanges: changes.filter((c) => c.t >= w.start - 2 && c.t <= w.end + 25),
      };
      const job = analyzeWindow({ model: cfg.model, frames, context: ctx })
        .then(({ data, usage }) => {
          addSpend(usage);
          const inRange = new Set(w.times);
          w.events = data.events.filter((e) => AI_EVENT_TYPES.includes(e.type))
            .map((e) => ({ ...e, t: snap(e.t, w.times) }))
            .filter((e) => inRange.has(e.t));
          w.status = 'done';
          delete w.error;
        })
        .catch((err) => {
          failed++;
          w.status = 'error';
          w.error = err.message;
        })
        .finally(() => {
          inflight.delete(job);
          save();
          progress();
        });
      inflight.add(job);
    }
    await Promise.all(inflight);
    if (failed) toast(`${failed} batch(es) failed; click Resume to retry them.`, 'warn');
  }

  function addSpend(usage) {
    auto.spent = (auto.spent || 0) + usageCost(usage, cfg.model);
  }

  function buildProposals() {
    if (!auto.windows?.some((w) => w.status === 'done') && !auto.readings) return;
    const prior = new Map((auto.proposals || []).map((p) => [key(p), p]));
    const { proposals, warnings } = reconcile({
      readings: auto.readings || [],
      aiEvents: auto.windows?.flatMap((w) => w.events) || [],
      roster: team.players,
      periods: game.periods,
      hasScoreboard: auto.hasScoreboard,
    });
    // Keep the coach's earlier review decisions where the same proposal comes back.
    for (const p of proposals) {
      const old = prior.get(key(p));
      if (old?.reviewed) Object.assign(p, { status: old.status, type: old.type, playerId: old.playerId, reviewed: true });
    }
    auto.proposals = proposals;
    auto.warnings = warnings;
    save();
  }
  const key = (p) => `${p.t}|${p.type}|${p.jersey}|${p.source}`;

  // ---- Step 5: review ----------------------------------------------------------------------

  function renderReview() {
    const box = $('#review');
    const props = auto.proposals || [];
    if (!props.length) {
      box.innerHTML = '<p class="hint">Proposed stats appear here after the AI analysis.</p>';
      return;
    }
    const needs = (p) => p.status === 'pending';
    const shown = props.filter((p) => (filter === 'review' ? needs(p) : filter === 'all' ? true : p.status === filter));
    const counts = {
      review: props.filter(needs).length,
      accepted: props.filter((p) => p.status === 'accepted').length,
      rejected: props.filter((p) => p.status === 'rejected').length,
      all: props.length,
    };
    const roster = [...team.players].sort(jerseySort);
    const typeOpts = (sel) => [...AI_EVENT_TYPES, 'TECH'].map((t) => `<option value="${t}" ${t === sel ? 'selected' : ''}>${EVENT_TYPES[t].label}</option>`).join('');
    const playerOpts = (sel) => `<option value="">— choose player —</option>${roster.map((p) => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>#${esc(p.number)} ${esc(playerName(p))}</option>`).join('')}`;
    const accepted = props.filter((p) => p.status === 'accepted' && (p.team === 'opp' || p.playerId));

    box.innerHTML = `
      ${(auto.warnings || []).length ? `<ul class="warnings">${auto.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
      <div class="actions review-bar">
        <div class="seg">
          ${['review', 'accepted', 'rejected', 'all'].map((f) => `<button class="btn sm ${filter === f ? 'active' : ''}" data-filter="${f}">${{ review: 'Needs review', accepted: 'Accepted', rejected: 'Rejected', all: 'All' }[f]} (${counts[f]})</button>`).join('')}
        </div>
        <button class="btn sm" data-bulk="accept">Accept all shown</button>
        <button class="btn sm ghost" data-bulk="reject">Reject all shown</button>
      </div>
      ${session.url ? '' : '<p class="hint">Choose the video file in step 1 to watch the clip for each play.</p>'}
      <div class="table-wrap">
        <table class="grid review">
          <thead><tr><th>Video</th><th>Per</th><th class="left">Stat</th><th class="left">Player</th><th>Conf</th><th class="left">Why flagged / notes</th><th></th></tr></thead>
          <tbody>
            ${shown.map((p) => `
              <tr data-id="${p.id}" class="st-${p.status}">
                <td><button class="vt" data-seek="${p.t}" ${session.url ? '' : 'disabled'}>▶ ${fmtVideoTime(p.t)}</button></td>
                <td>${periodLabel(p.period, game.periods)}${p.clock != null ? ` <span class="muted">${formatClock(p.clock)}</span>` : ''}</td>
                <td class="left">${p.team === 'opp' ? `<b>${esc(game.opponent)}</b> +${p.value}` : `<select data-type>${typeOpts(p.type)}</select>`}</td>
                <td class="left">${p.team === 'opp' ? '' : `<select data-player class="${p.playerId ? '' : 'missing'}">${playerOpts(p.playerId)}</select>${p.jersey && !p.playerId ? ` <span class="muted small">saw #${esc(p.jersey)}</span>` : ''}`}</td>
                <td><span class="conf ${p.confidence >= 0.75 ? 'hi' : p.confidence >= 0.5 ? 'mid' : 'lo'}">${Math.round(p.confidence * 100)}%</span></td>
                <td class="left small">${[...p.flags.map((f) => `<span class="pill flag">${esc(FLAG_TEXT[f] || f)}</span>`), p.source === 'scoreboard' ? '<span class="pill">from scoreboard</span>' : '', esc(p.note)].filter(Boolean).join(' ')}</td>
                <td class="row-actions">
                  <button class="btn sm ${p.status === 'accepted' ? 'active' : ''}" data-set="accepted">✓</button>
                  <button class="btn sm ghost ${p.status === 'rejected' ? 'active' : ''}" data-set="rejected">✗</button>
                </td>
              </tr>`).join('') || '<tr><td colspan="7" class="muted">Nothing here.</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="actions">
        <button class="btn primary" id="apply">Add ${accepted.length} accepted stat${accepted.length === 1 ? '' : 's'} to box score</button>
        ${auto.appliedAt ? `<span class="muted small">Last added ${new Date(auto.appliedAt).toLocaleString()}. Adding again replaces the earlier auto-tracked stats (manual entries are kept).</span>` : ''}
      </div>`;

    box.querySelectorAll('[data-filter]').forEach((b) => { b.onclick = () => { filter = b.dataset.filter; renderReview(); }; });
    box.querySelectorAll('[data-bulk]').forEach((b) => {
      b.onclick = () => {
        for (const p of shown) {
          if (b.dataset.bulk === 'accept' && p.team !== 'opp' && !p.playerId) continue;
          p.status = b.dataset.bulk === 'accept' ? 'accepted' : 'rejected';
          p.reviewed = true;
        }
        save();
        renderReview();
        if (b.dataset.bulk === 'accept' && shown.some((p) => p.team !== 'opp' && !p.playerId)) toast('Plays without a player were left for you to assign.', 'warn');
      };
    });
    box.querySelectorAll('tr[data-id]').forEach((tr) => {
      const p = props.find((x) => x.id === tr.dataset.id);
      tr.querySelector('[data-type]')?.addEventListener('change', (e) => { p.type = e.target.value; p.reviewed = true; save(); });
      tr.querySelector('[data-player]')?.addEventListener('change', (e) => {
        p.playerId = e.target.value || null;
        p.reviewed = true;
        if (p.playerId && p.status === 'pending') p.status = 'accepted';
        save();
        renderReview();
      });
      tr.querySelectorAll('[data-set]').forEach((b) => {
        b.onclick = () => {
          if (b.dataset.set === 'accepted' && p.team !== 'opp' && !p.playerId) return toast('Choose the player first.', 'warn');
          p.status = p.status === b.dataset.set ? 'pending' : b.dataset.set;
          p.reviewed = true;
          save();
          renderReview();
        };
      });
    });
    box.querySelectorAll('[data-seek]').forEach((b) => {
      b.onclick = () => {
        video.currentTime = Math.max(0, Number(b.dataset.seek) - 5);
        video.play();
        $('#sec-video').scrollIntoView({ behavior: 'smooth' });
      };
    });
    box.querySelector('#apply').onclick = apply;
  }

  function apply() {
    const accepted = (auto.proposals || []).filter((p) => p.status === 'accepted' && (p.team === 'opp' || p.playerId));
    const pending = (auto.proposals || []).filter((p) => p.status === 'pending').length;
    if (pending && !confirm(`${pending} play(s) still need review and won't be added. Continue?`)) return;
    game.events = game.events.filter((e) => !e.auto);
    for (const p of accepted) {
      const ev = {
        id: uid(), type: p.team === 'opp' ? 'OPP_PTS' : p.type, playerId: p.team === 'opp' ? OPP : p.playerId,
        period: p.period || 1, clock: p.clock, t: p.t, auto: true,
      };
      if (p.team === 'opp') ev.value = p.value;
      game.events.push(ev);
      if (p.team !== 'opp' && !game.played.includes(p.playerId)) game.played.push(p.playerId);
    }
    game.events.sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity));
    if (game.status === 'scheduled') game.status = 'in-progress';
    auto.appliedAt = Date.now();
    save();
    toast(`Added ${accepted.length} stats to the box score.`);
    location.hash = `#/game/${game.id}/box`;
  }

  return () => {
    // Leaving the page pauses a running analysis; finished batches are already saved.
    if (session.running) session.stop = true;
  };
}

function snap(t, times) {
  let best = times[0];
  for (const x of times) if (Math.abs(x - t) < Math.abs(best - t)) best = x;
  return best;
}
