// Claude API calls for auto-tracking. Runs in the browser with the coach's own API key.

import Anthropic from '../../vendor/anthropic-sdk.mjs';
import { AI_EVENT_TYPES } from './reconcile.js';

const KEY_STORAGE = 'hoopstracker.anthropicKey';

// The API key is kept apart from the app data so it never ends up in a backup file.
export function getApiKey() {
  try { return localStorage.getItem(KEY_STORAGE) || ''; } catch { return ''; }
}
export function setApiKey(key) {
  try {
    if (key) localStorage.setItem(KEY_STORAGE, key);
    else localStorage.removeItem(KEY_STORAGE);
  } catch { /* storage blocked */ }
}

function client() {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error('Add your Anthropic API key in Settings first.');
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 4 });
}

// Server-side refusal fallback: if the model declines, the API retries on a fallback model in the same call.
async function create(params) {
  const response = await client().beta.messages.create({
    ...params,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  });
  if (response.stop_reason === 'refusal') {
    throw new Error(`Claude declined this batch (${response.stop_details?.category || 'refusal'}).`);
  }
  if (response.stop_reason === 'max_tokens') throw new Error('Response was cut off (max_tokens).');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { data: JSON.parse(text), usage: response.usage, model: response.model };
}

export async function testKey(model) {
  const r = await client().messages.create({ model, max_tokens: 16, messages: [{ role: 'user', content: 'Reply with OK.' }] });
  return r.model;
}

// ---- Scoreboard reading ------------------------------------------------------------------

const SCOREBOARD_SCHEMA = {
  type: 'object',
  properties: {
    readings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          row: { type: 'integer', description: 'Row number printed at the left of the row' },
          our: { type: 'integer', description: 'Value in the OUR SCORE box, or -1 if unreadable' },
          opp: { type: 'integer', description: 'Value in the OPP SCORE box, or -1 if unreadable' },
          period: { type: 'string', description: 'Period exactly as shown (e.g. "1st", "Q3", "OT"), or ""' },
          clock: { type: 'string', description: 'Game clock as m:ss, or ""' },
          legible: { type: 'boolean', description: 'false if the scoreboard is hidden, blank, or replaced by a graphic' },
        },
        required: ['row', 'our', 'opp', 'period', 'clock', 'legible'],
        additionalProperties: false,
      },
    },
  },
  required: ['readings'],
  additionalProperties: false,
};

/** `image` is a base64 JPEG mosaic: one row per reading, columns OUR | OPP | PERIOD | CLOCK. */
export async function readScoreboardMosaic({ model, image, rows, columns }) {
  return create({
    model,
    max_tokens: 8000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCOREBOARD_SCHEMA } },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
        {
          type: 'text',
          text: `This image stacks ${rows} rows cropped from a basketball broadcast's on-screen scoreboard. `
            + `Each row is numbered at the left and has these boxes left to right: ${columns.join(' | ')}. `
            + 'Read every row. Use -1 or "" for anything you cannot read, and set legible=false for rows where the scoreboard is hidden or covered.',
        },
      ],
    }],
  });
}

// ---- Play analysis -----------------------------------------------------------------------

const EVENTS_SCHEMA = {
  type: 'object',
  properties: {
    events: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          t: { type: 'number', description: 'Time label (seconds) of the frame where the action happens' },
          type: { type: 'string', enum: AI_EVENT_TYPES },
          jersey: { type: 'string', description: 'Jersey number of OUR player who made the play, or "" if not legible' },
          confidence: { type: 'number', description: '0 to 1: how sure you are this happened and is attributed correctly' },
          note: { type: 'string', description: 'A few words describing what you saw' },
        },
        required: ['t', 'type', 'jersey', 'confidence', 'note'],
        additionalProperties: false,
      },
    },
  },
  required: ['events'],
  additionalProperties: false,
};

const SYSTEM = `You are a high-school basketball statistician charting one team's stats from broadcast video frames (usually a single wide camera that follows the ball).

Report ONLY actions by players on OUR team, using these event types:
- FG2_MADE / FG2_MISS: two-point field goal attempt (inside the arc). FG3_MADE / FG3_MISS: three-point attempt (shooter's feet behind the arc).
- FT_MADE / FT_MISS: free throw attempt.
- OREB: our player rebounds our own missed shot. DREB: our player rebounds the opponent's missed shot.
- AST: our player's pass leads directly to a made basket by a teammate.
- STL: our player takes the ball from the opponent (interception or strip). BLK: our player blocks an opponent's shot.
- TO: our player loses the ball to the opponent (bad pass, lost dribble, travel, offensive foul, out of bounds).
- PF: our player commits a foul (look for the whistle stoppage, referee signal, or free throws that follow).
- CHG: our player takes a charge (offensive foul drawn while set). DEFL: our player deflects a pass or dribble without gaining possession.

Rules:
- Frames are about one second apart, so a shot may only appear as a release in one frame and the ball at the rim in the next. Use the ball's flight, the net, players' reactions and who gets the ball next.
- Count every attempt, made or missed. A made shot is followed by the other team inbounding under that basket.
- Only report events that happen in frames NOT marked CONTEXT. Context frames are there to show what led up to the first new frame.
- Give the jersey number only when you can actually read it in some frame; otherwise use "". Never guess a number.
- Use confidence below 0.5 when you are unsure the action happened. It is better to report an uncertain event with low confidence than to miss it.
- If nothing happens, return an empty list.`;

export async function analyzeWindow({ model, frames, context }) {
  const roster = context.roster.map((p) => `#${p.number} ${p.first} ${p.last}`.trim()).join(', ');
  const anchors = context.scoreChanges.length
    ? `Scoreboard changes in this stretch (the scoreboard usually updates a few seconds after the basket): ${context.scoreChanges
      .map((c) => `t=${c.t}s ${c.team === 'us' ? 'OUR' : 'OPPONENT'} score +${c.points}`).join('; ')}.`
    : 'No score changes were detected on the scoreboard in this stretch.';
  const content = [{
    type: 'text',
    text: `OUR team: ${context.teamName}, wearing ${context.ourColor || 'see roster'} jerseys. `
      + `Opponent: ${context.opponent}, wearing ${context.oppColor || 'the other color'}.\n`
      + `Our roster: ${roster}.\n${anchors}\nFrames follow, each labeled with its time in seconds.`,
  }];
  for (const f of frames) {
    content.push({ type: 'text', text: `${f.context ? 'CONTEXT ' : ''}Frame t=${f.t}s` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.image } });
  }
  content.push({ type: 'text', text: 'List every action by OUR players in the non-context frames.' });
  return create({
    model,
    max_tokens: 16000,
    system: SYSTEM,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: EVENTS_SCHEMA } },
    messages: [{ role: 'user', content }],
  });
}
