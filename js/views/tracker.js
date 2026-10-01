// Live stat tracker: video panel + scoreboard/clock + player picker + stat pad + play-by-play.

import { activeTeam, getGame, save, uid } from '../store.js';
import { esc, playerName, fmtVideoTime, toast, download } from '../util.js';
import {
  EVENT_TYPES, TEAM, OPP, computeBoxScore, formatClock, parseClock, periodLabel, jerseySort, pointsForEvent,
} from '../stats.js';

// Media survives re-renders (e.g. hopping to the box score and back) so a capture isn't lost.
const media = {
  gameId: null,
  mode: 'nfhs', // 'nfhs' | 'capture' | 'file'
  fileUrl: null,
  fileName: '',
  stream: null,
  recorder: null,
  recChunks: [],
  recStart: null,
  nfhsWin: null,
};

const KEYMAP = Object.fromEntries(Object.entries(EVENT_TYPES).filter(([, d]) => d.key).map(([t, d]) => [d.key, t]));

export function render(el, gameId) {
  const team = activeTeam();
  const game = getGame(gameId);
  if (!game || game.teamId !== team.id) {
    el.innerHTML = '<section class="card"><p>Game not found for this team. <a href="#/games">Back to games</a></p></section>';
    return null;
  }
  if (media.gameId !== gameId) resetMedia(gameId, game);

  let selected = null; // playerId, TEAM, or null
  let numBuf = '';
  let numTimer = null;
  let tickTimer = null;
  let lastTick = 0;
  let lastSave = 0;

  el.innerHTML = layout(game, team);
  const $ = (s) => el.querySelector(s);
  const video = $('#video');

  attachMedia();
  drawAll();

  // ---- Rendering --------------------------------------------------------------------------

  function drawAll() {
    drawScoreboard();
    drawPlayers();
    drawLog();
    drawSelection();
  }

  function drawScoreboard() {
    const box = computeBoxScore(game, team.players);
    $('#score-us').textContent = box.score;
    $('#score-them').textContent = box.opp;
    $('#period').textContent = periodLabel(game.clock.period, game.periods);
    drawClock();
    const teamFouls = game.events.filter((e) => e.type === 'PF' && e.period === game.clock.period && e.playerId !== OPP).length;
    $('#team-fouls').textContent = teamFouls;
    $('#status').value = game.status;
  }

  function drawClock() {
    $('#clock').textContent = formatClock(game.clock.remaining);
    $('#clock-btn').textContent = game.clock.running ? '❚❚ Stop clock (C)' : '▶ Start clock (C)';
    $('#clock-btn').classList.toggle('live', game.clock.running);
  }

  function drawPlayers() {
    const box = computeBoxScore(game, team.players);
    const lines = new Map(box.players.map((r) => [r.player.id, r.line]));
    const roster = team.players.filter((p) => p.active !== false || game.played.includes(p.id)).sort(jerseySort);
    const card = (p) => {
      const l = lines.get(p.id);
      const on = game.onCourt.includes(p.id);
      return `
        <div class="pcard ${on ? 'on' : ''} ${l?.pf >= 5 ? 'fouled-out' : ''}" data-pid="${p.id}" title="Click to select · ⇄ to sub">
          <span class="pnum">${esc(p.number)}</span>
          <span class="pname">${esc(p.last || p.first)}</span>
          <span class="pline">${l?.pts ?? 0}p ${l?.reb ?? 0}r ${l?.ast ?? 0}a · <b class="${l?.pf >= 4 ? 'warn' : ''}">${l?.pf ?? 0}f</b></span>
          <button class="sub" data-sub="${p.id}" title="${on ? 'Sub out' : 'Sub in'}">${on ? '↓' : '↑'}</button>
        </div>`;
    };
    const onCourt = roster.filter((p) => game.onCourt.includes(p.id));
    const bench = roster.filter((p) => !game.onCourt.includes(p.id));
    $('#on-court').innerHTML = onCourt.map(card).join('') +
      (onCourt.length < 5 ? `<div class="pcard placeholder">${5 - onCourt.length} open spot${onCourt.length === 4 ? '' : 's'} — tap ↑ on a bench player</div>` : '');
    $('#bench').innerHTML = bench.map(card).join('') +
      `<div class="pcard team-card" data-pid="${TEAM}" title="Team rebounds / team turnovers (M)"><span class="pnum">T</span><span class="pname">Team</span><span class="pline">reb / TO</span></div>`;
    $('#court-count').textContent = `${onCourt.length}/5`;
    drawSelection();
  }

  function drawSelection() {
    el.querySelectorAll('.pcard[data-pid]').forEach((c) => c.classList.toggle('selected', c.dataset.pid === selected));
    const p = team.players.find((x) => x.id === selected);
    $('#selected').innerHTML = selected === TEAM ? '<strong>Team</strong>'
      : p ? `<strong>#${esc(p.number)} ${esc(playerName(p))}</strong>`
        : '<span class="muted">Select a player (click, or type jersey #)</span>';
    $('#numbuf').textContent = numBuf ? `#${numBuf}…` : '';
  }

  function drawLog() {
    const byId = new Map(team.players.map((p) => [p.id, p]));
    const rows = [...game.events].reverse().slice(0, 200);
    $('#log').innerHTML = rows.length ? rows.map((e) => {
      const who = e.playerId === OPP ? `<em>${esc(game.opponent)}</em>`
        : e.playerId === TEAM ? 'Team'
          : byId.get(e.playerId) ? `#${esc(byId.get(e.playerId).number)} ${esc(byId.get(e.playerId).last)}` : '?';
      const what = e.type === 'OPP_PTS' ? `+${e.value}` : EVENT_TYPES[e.type]?.label;
      const seekable = e.t != null && media.mode === 'file' && media.fileUrl;
      return `<li class="${pointsForEvent(e.type) ? 'score' : ''} ${e.playerId === OPP ? 'opp' : ''}">
        <span class="when">${periodLabel(e.period, game.periods)} ${e.clock != null ? formatClock(e.clock) : ''}</span>
        <span class="who">${who}</span>
        <span class="what">${esc(what)}</span>
        ${e.t != null ? `<button class="vt ${seekable ? '' : 'off'}" data-seek="${e.t}" title="Jump video here">▶ ${fmtVideoTime(e.t)}</button>` : '<span></span>'}
        <button class="del" data-del="${e.id}" title="Delete">×</button>
      </li>`;
    }).join('') : '<li class="muted">No events yet.</li>';
    $('#event-count').textContent = game.events.length;
  }

  // ---- Recording events --------------------------------------------------------------------

  function videoTime() {
    if (media.mode === 'file' && media.fileUrl && !Number.isNaN(video.currentTime)) return Math.round(video.currentTime * 10) / 10;
    if (media.mode === 'capture' && media.recStart) return Math.round((performance.now() - media.recStart) / 100) / 10;
    return null;
  }

  function record(type, playerId = selected, extra = {}) {
    if (type !== 'OPP_PTS' && !playerId) {
      toast('Select a player first.', 'warn');
      return;
    }
    if (playerId === TEAM && !['OREB', 'DREB', 'TO'].includes(type)) {
      toast('Team stats are limited to rebounds and turnovers.', 'warn');
      return;
    }
    game.events.push({
      id: uid(), type, playerId, period: game.clock.period, clock: Math.round(game.clock.remaining), t: videoTime(), ...extra,
    });
    if (playerId !== TEAM && playerId !== OPP && !game.played.includes(playerId)) game.played.push(playerId);
    if (game.status === 'scheduled') game.status = 'in-progress';
    save();
    drawScoreboard();
    drawPlayers();
    drawLog();
    flash(type);
  }

  function flash(type) {
    const b = el.querySelector(`[data-stat="${type}"]`);
    if (!b) return;
    b.classList.add('flash');
    setTimeout(() => b.classList.remove('flash'), 250);
  }

  function undo() {
    const e = game.events.pop();
    if (!e) return;
    save();
    toast(`Undid: ${e.type === 'OPP_PTS' ? `opponent +${e.value}` : EVENT_TYPES[e.type].label}`);
    drawAll();
  }

  function toggleCourt(pid) {
    if (game.onCourt.includes(pid)) {
      game.onCourt = game.onCourt.filter((x) => x !== pid);
    } else {
      if (game.onCourt.length >= 5) {
        toast('Five players are already on the court — sub someone out first.', 'warn');
        return;
      }
      game.onCourt.push(pid);
      if (!game.played.includes(pid)) game.played.push(pid);
    }
    save();
    drawPlayers();
  }

  // ---- Clock (drives minutes played) ---------------------------------------------------------

  function setRunning(run) {
    if (run && game.clock.remaining <= 0) {
      toast('Period is over — advance to the next period.', 'warn');
      return;
    }
    if (run && game.onCourt.length !== 5) toast(`Heads up: ${game.onCourt.length} players on court. Minutes are credited to on-court players.`, 'warn');
    game.clock.running = run;
    clearInterval(tickTimer);
    if (run) {
      lastTick = performance.now();
      tickTimer = setInterval(tick, 200);
    }
    save();
    drawClock();
  }

  function tick() {
    const now = performance.now();
    const dt = Math.min((now - lastTick) / 1000, game.clock.remaining);
    lastTick = now;
    game.clock.remaining -= dt;
    for (const pid of game.onCourt) game.seconds[pid] = (game.seconds[pid] || 0) + dt;
    if (game.clock.remaining <= 0) {
      game.clock.remaining = 0;
      setRunning(false);
      toast(`End of ${periodLabel(game.clock.period, game.periods)}`);
    }
    drawClock();
    if (now - lastSave > 2000) {
      lastSave = now;
      save();
    }
  }

  function setPeriod(delta) {
    const next = game.clock.period + delta;
    if (next < 1) return;
    setRunning(false);
    game.clock.period = next;
    game.clock.remaining = next > game.periods ? game.otLen : game.periodLen;
    save();
    drawScoreboard();
  }

  // ---- Video -------------------------------------------------------------------------------

  function attachMedia() {
    el.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === media.mode));
    el.querySelectorAll('.mode-pane').forEach((p) => { p.hidden = p.dataset.pane !== media.mode; });
    video.hidden = media.mode === 'nfhs' || (media.mode === 'file' && !media.fileUrl) || (media.mode === 'capture' && !media.stream);
    if (media.mode === 'file' && media.fileUrl) {
      video.srcObject = null;
      if (video.src !== media.fileUrl) video.src = media.fileUrl;
      video.controls = true;
      video.muted = false;
    } else if (media.mode === 'capture' && media.stream) {
      video.removeAttribute('src');
      video.srcObject = media.stream;
      video.controls = false;
      video.muted = true;
      video.play().catch(() => {});
    } else {
      video.pause();
    }
    $('#file-name').textContent = media.fileName || game.videoFileName || '';
    $('#rec-btn').textContent = media.recorder ? '■ Stop & save recording' : '● Record capture';
    $('#rec-btn').classList.toggle('live', !!media.recorder);
    $('#rec-btn').disabled = !media.stream;
    $('#cap-btn').textContent = media.stream ? 'Stop capture' : 'Capture NFHS tab/window';
    drawLog();
  }

  async function startCapture() {
    if (media.stream) {
      stopCapture();
      attachMedia();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast('Screen capture is not supported in this browser. Use Chrome, Edge or Firefox on a computer.', 'warn');
      return;
    }
    try {
      media.stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
      media.stream.getVideoTracks()[0].addEventListener('ended', () => {
        stopCapture();
        if (document.body.contains(video)) attachMedia();
      });
      attachMedia();
    } catch (err) {
      if (err.name !== 'NotAllowedError') toast(`Capture failed: ${err.message}`, 'warn');
    }
  }

  function stopCapture() {
    if (media.recorder) stopRecording();
    media.stream?.getTracks().forEach((t) => t.stop());
    media.stream = null;
  }

  function startRecording() {
    if (!media.stream) return;
    const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    media.recChunks = [];
    media.recorder = new MediaRecorder(media.stream, type ? { mimeType: type } : undefined);
    media.recorder.ondataavailable = (e) => e.data.size && media.recChunks.push(e.data);
    media.recorder.onstop = () => {
      const name = `${game.date}_${game.opponent}_game.webm`.replace(/[^\w.-]+/g, '_');
      download(name, new Blob(media.recChunks, { type: 'video/webm' }));
      game.videoFileName = name;
      save();
      toast('Recording saved. Load it later under "Video file" — tagged events will line up with it.');
    };
    media.recorder.start(1000);
    media.recStart = performance.now();
    toast('Recording. Events tagged now get timestamps in the recording.');
  }

  function stopRecording() {
    media.recorder?.stop();
    media.recorder = null;
    media.recStart = null;
  }

  function openNfhs() {
    const url = game.nfhsUrl || 'https://www.nfhsnetwork.com/';
    const w = Math.round(screen.availWidth * 0.6);
    media.nfhsWin = window.open(url, 'nfhs-video', `popup,width=${w},height=${Math.round(w * 0.6)},left=0,top=0`);
    if (!media.nfhsWin) toast('Popup blocked — allow popups for this site, or use the link to open it in a tab.', 'warn');
  }

  // ---- Wiring ------------------------------------------------------------------------------

  el.addEventListener('click', (e) => {
    const t = e.target.closest('button, .pcard, [data-mode]');
    if (!t) return;
    // Don't leave buttons focused: Space/Enter would re-trigger them instead of driving the video.
    if (t.tagName === 'BUTTON') t.blur();
    if (t.dataset.stat) return record(t.dataset.stat);
    if (t.dataset.opp) return record('OPP_PTS', OPP, { value: Number(t.dataset.opp) });
    if (t.dataset.sub) {
      e.stopPropagation();
      return toggleCourt(t.dataset.sub);
    }
    if (t.dataset.pid) {
      selected = selected === t.dataset.pid ? null : t.dataset.pid;
      return drawSelection();
    }
    if (t.dataset.del) {
      game.events = game.events.filter((x) => x.id !== t.dataset.del);
      save();
      return drawAll();
    }
    if (t.dataset.seek) {
      if (media.mode === 'file' && media.fileUrl) {
        video.currentTime = Math.max(0, Number(t.dataset.seek) - 3);
        video.play();
      } else toast('Load the game video under "Video file" to jump to events.', 'warn');
      return;
    }
    if (t.dataset.mode) {
      media.mode = t.dataset.mode;
      return attachMedia();
    }
    if (t.dataset.rate) {
      video.playbackRate = Number(t.dataset.rate);
      el.querySelectorAll('[data-rate]').forEach((b) => b.classList.toggle('active', b === t));
    }
  });

  $('#clock-btn').onclick = () => setRunning(!game.clock.running);
  $('#clock').onclick = () => {
    const v = prompt('Set game clock (m:ss)', formatClock(game.clock.remaining));
    const s = v == null ? null : parseClock(v);
    if (s == null) return;
    game.clock.remaining = s;
    save();
    drawClock();
  };
  $('#prev-period').onclick = () => setPeriod(-1);
  $('#next-period').onclick = () => setPeriod(1);
  $('#undo').onclick = undo;
  $('#status').onchange = (e) => {
    game.status = e.target.value;
    if (game.status === 'final') setRunning(false);
    save();
  };
  $('#open-nfhs').onclick = openNfhs;
  $('#cap-btn').onclick = startCapture;
  $('#rec-btn').onclick = () => (media.recorder ? stopRecording() : startRecording(), attachMedia());
  $('#file-input').onchange = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (media.fileUrl) URL.revokeObjectURL(media.fileUrl);
    media.fileUrl = URL.createObjectURL(f);
    media.fileName = f.name;
    game.videoFileName = f.name;
    save();
    attachMedia();
  };

  function onKey(e) {
    if (e.target.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (e.shiftKey && /^Digit[123]$/.test(e.code)) {
      e.preventDefault();
      return record('OPP_PTS', OPP, { value: Number(e.code.slice(5)) });
    }
    if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      return typeNumber(e.key);
    }
    if (KEYMAP[k] && !e.shiftKey) {
      e.preventDefault();
      return record(KEYMAP[k]);
    }
    const fileVideo = media.mode === 'file' && media.fileUrl;
    switch (e.key) {
      case ' ':
        if (fileVideo) { e.preventDefault(); video.paused ? video.play() : video.pause(); }
        break;
      case 'ArrowLeft':
        if (fileVideo) { e.preventDefault(); video.currentTime -= e.shiftKey ? 1 : 5; }
        break;
      case 'ArrowRight':
        if (fileVideo) { e.preventDefault(); video.currentTime += e.shiftKey ? 1 : 5; }
        break;
      case 'c': case 'C':
        setRunning(!game.clock.running);
        break;
      case 'z': case 'Z': case 'Backspace':
        e.preventDefault();
        undo();
        break;
      case 'm': case 'M':
        selected = TEAM;
        drawSelection();
        break;
      case 'o': case 'O':
        if (selected && selected !== TEAM) toggleCourt(selected);
        break;
      case 'Escape':
        selected = null;
        numBuf = '';
        drawSelection();
        break;
      default:
    }
  }

  function typeNumber(d) {
    clearTimeout(numTimer);
    numBuf += d;
    const pool = team.players.filter((p) => p.active !== false || game.played.includes(p.id));
    const exact = pool.find((p) => String(p.number) === numBuf);
    const longer = pool.some((p) => String(p.number).startsWith(numBuf) && String(p.number) !== numBuf);
    const commit = () => {
      const hit = pool.find((p) => String(p.number) === numBuf);
      if (hit) selected = hit.id;
      else toast(`No player #${numBuf}`, 'warn');
      numBuf = '';
      drawSelection();
    };
    if (exact && !longer) return commit();
    if (!exact && !longer) return commit();
    drawSelection();
    numTimer = setTimeout(commit, 800);
  }

  document.addEventListener('keydown', onKey);
  if (game.clock.running) setRunning(true);

  return () => {
    document.removeEventListener('keydown', onKey);
    clearTimeout(numTimer);
    if (game.clock.running) {
      clearInterval(tickTimer);
      game.clock.running = false;
      save();
    }
  };
}

function resetMedia(gameId, game) {
  if (media.recorder) stopRecordingSilently();
  media.stream?.getTracks().forEach((t) => t.stop());
  if (media.fileUrl) URL.revokeObjectURL(media.fileUrl);
  Object.assign(media, {
    gameId, mode: game.nfhsUrl ? 'nfhs' : 'file', fileUrl: null, fileName: '', stream: null, recorder: null, recStart: null,
  });
}

function stopRecordingSilently() {
  try { media.recorder.stop(); } catch { /* already stopped */ }
}

function layout(game, team) {
  const statBtn = (type) => {
    const d = EVENT_TYPES[type];
    const cls = type.endsWith('_MADE') ? 'make' : type.endsWith('_MISS') ? 'miss' : '';
    return `<button class="stat ${cls}" data-stat="${type}" title="${d.label} (${d.key.toUpperCase()})">${d.short}<kbd>${d.key.toUpperCase()}</kbd></button>`;
  };
  return `
  <div class="tracker">
    <section class="video-panel card">
      <div class="panel-head">
        <a href="#/games" class="back">← Games</a>
        <h2>${esc(team.name)} ${game.location === 'away' ? '@' : 'vs'} ${esc(game.opponent)}</h2>
        <span class="actions">
          <a class="btn sm" href="#/game/${game.id}/auto">Auto-track (AI)</a>
          <a class="btn sm" href="#/game/${game.id}/box">Box score / Export →</a>
        </span>
      </div>
      <div class="mode-tabs">
        <button data-mode="nfhs">NFHS window</button>
        <button data-mode="capture">Capture NFHS tab</button>
        <button data-mode="file">Video file</button>
      </div>
      <div class="mode-pane" data-pane="nfhs">
        <p>NFHS Network does not allow its player to be embedded in other sites, so open the stream in its own
        window and place it beside this one. Use the game clock below to stay in sync.</p>
        <button class="btn primary" id="open-nfhs">Open NFHS stream ↗</button>
        ${game.nfhsUrl ? `<a class="small" href="${esc(game.nfhsUrl)}" target="_blank" rel="noopener">or open in a new tab</a>` : '<span class="small muted">Add the event link to this game (Games → Edit) to open it directly.</span>'}
      </div>
      <div class="mode-pane" data-pane="capture">
        <p>Play the game on NFHS Network in another tab, then capture that tab to watch it here. Optionally record
        the capture to a file so you can re-watch and jump to any tagged play later.</p>
        <div class="actions">
          <button class="btn primary" id="cap-btn">Capture NFHS tab/window</button>
          <button class="btn" id="rec-btn">● Record capture</button>
        </div>
      </div>
      <div class="mode-pane" data-pane="file">
        <p>Load a downloaded or recorded game video. Every stat is stamped with the video time, so you can click any
        play in the log to jump back to it. <kbd>Space</kbd> play/pause · <kbd>←</kbd>/<kbd>→</kbd> 5s · <kbd>Shift</kbd>+arrows 1s</p>
        <div class="actions">
          <label class="btn primary">Choose video file<input type="file" accept="video/*" id="file-input" hidden /></label>
          <span id="file-name" class="muted small"></span>
          <span class="rates">Speed:
            ${[0.5, 1, 1.5, 2].map((r) => `<button class="btn sm ${r === 1 ? 'active' : ''}" data-rate="${r}">${r}×</button>`).join('')}
          </span>
        </div>
      </div>
      <video id="video" playsinline hidden></video>

      <div class="scoreboard">
        <div class="team-score"><span class="lbl">${esc(team.name)}</span><span id="score-us" class="big">0</span></div>
        <div class="clockbox">
          <div class="period-row">
            <button class="btn sm ghost" id="prev-period" title="Previous period">‹</button>
            <span id="period">Q1</span>
            <button class="btn sm ghost" id="next-period" title="Next period">›</button>
          </div>
          <button id="clock" class="clock" title="Click to set the clock">8:00</button>
          <button id="clock-btn" class="btn sm">▶ Start clock (C)</button>
          <div class="small muted">Team fouls this period: <b id="team-fouls">0</b></div>
        </div>
        <div class="team-score"><span class="lbl">${esc(game.opponent)}</span><span id="score-them" class="big">0</span>
          <div class="opp-btns">
            <button class="btn sm" data-opp="1" title="Shift+1">+1</button>
            <button class="btn sm" data-opp="2" title="Shift+2">+2</button>
            <button class="btn sm" data-opp="3" title="Shift+3">+3</button>
          </div>
        </div>
      </div>
      <div class="game-status">
        <label>Status
          <select id="status"><option value="scheduled">scheduled</option><option value="in-progress">in-progress</option><option value="final">final</option></select>
        </label>
        <details class="keys">
          <summary>Keyboard shortcuts</summary>
          <ul>
            <li>Type a <b>jersey number</b> to select that player · <kbd>M</kbd> Team · <kbd>Esc</kbd> clear</li>
            <li>Stat keys are shown on each button</li>
            <li><kbd>Shift</kbd>+<kbd>1</kbd>/<kbd>2</kbd>/<kbd>3</kbd> opponent scores</li>
            <li><kbd>O</kbd> sub selected player in/out · <kbd>C</kbd> start/stop clock · <kbd>Z</kbd> undo</li>
          </ul>
        </details>
      </div>
    </section>

    <section class="entry-panel card">
      <div class="selected-bar"><span id="selected"></span><span id="numbuf" class="muted"></span></div>
      <div class="stat-pad">
        <div class="pad shots">${['FG2_MADE', 'FG3_MADE', 'FT_MADE', 'FG2_MISS', 'FG3_MISS', 'FT_MISS'].map(statBtn).join('')}</div>
        <div class="pad other">${['OREB', 'DREB', 'AST', 'STL', 'BLK', 'TO', 'PF', 'TECH', 'CHG', 'DEFL'].map(statBtn).join('')}</div>
        <button class="btn ghost" id="undo">↶ Undo last (Z)</button>
      </div>
      <h3>On court <span id="court-count" class="muted"></span></h3>
      <div id="on-court" class="players"></div>
      <h3>Bench</h3>
      <div id="bench" class="players"></div>
    </section>

    <section class="log-panel card">
      <h3>Play-by-play <span class="muted" id="event-count"></span></h3>
      <ol id="log" class="log"></ol>
    </section>
  </div>`;
}
