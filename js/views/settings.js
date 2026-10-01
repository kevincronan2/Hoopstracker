import { state, save, exportBackup, importBackup } from '../store.js';
import { esc, download, readFile, toast } from '../util.js';
import { resolveMpFields, DEFAULT_MP_FIELDS, JERSEY_FIELD } from '../maxpreps.js';
import { STAT_COLUMNS } from '../stats.js';
import { render as rerender } from '../app.js';
import { MODELS, DEFAULT_AUTO_SETTINGS } from '../auto/plan.js';
import { getApiKey, setApiKey, testKey } from '../auto/claude.js';

const LABELS = Object.fromEntries(STAT_COLUMNS.map((c) => [c.key, `${c.label} — ${c.title}`]));

export function render(el) {
  const s = state.settings;
  const fields = resolveMpFields(s.mpFields);
  const ai = { ...DEFAULT_AUTO_SETTINGS, ...(s.auto || {}) };
  const key = getApiKey();

  el.innerHTML = `
    <section class="card">
      <h1>Settings</h1>
      <form id="mp-form">
        <h2>MaxPreps</h2>
        <label>Stat Supplier ID (32 characters)
          <input name="supplierId" value="${esc(s.supplierId)}" maxlength="36" spellcheck="false" placeholder="Required on line 1 of every MaxPreps import file" />
        </label>
        <p class="hint">MaxPreps credits imported stats to a Stat Supplier ID. Find yours (or request one) in your MaxPreps
        coach/stat-entry account, or ask MaxPreps support. Field rules are documented on
        <a href="https://www.maxpreps.com/utility/stat_import/field_specs.aspx" target="_blank" rel="noopener">MaxPreps' stat import spec</a>.</p>

        <h3>Export fields</h3>
        <p class="hint">The first column is always <code>${JERSEY_FIELD}</code>. Field names must match MaxPreps' names exactly —
        compare them against the spec page above and edit if needed. Uncheck a field to leave it out (MaxPreps then keeps whatever value it already has).</p>
        <div class="table-wrap">
          <table class="grid fields">
            <thead><tr><th>Export</th><th class="left">Stat</th><th class="left">MaxPreps field name</th></tr></thead>
            <tbody>
              ${fields.map((f) => `
                <tr>
                  <td><input type="checkbox" name="en_${f.key}" ${f.enabled ? 'checked' : ''} /></td>
                  <td class="left">${esc(LABELS[f.key] || f.key)}</td>
                  <td class="left"><input name="nm_${f.key}" value="${esc(f.name)}" spellcheck="false" /></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>

        <h2>Game defaults</h2>
        <div class="row">
          <label>Periods<select name="periods"><option value="4" ${s.periods == 4 ? 'selected' : ''}>4 quarters</option><option value="2" ${s.periods == 2 ? 'selected' : ''}>2 halves</option></select></label>
          <label>Period length (min)<input type="number" name="periodLen" min="1" max="20" value="${esc(s.periodLen)}" /></label>
          <label>Overtime length (min)<input type="number" name="otLen" min="1" max="10" value="${esc(s.otLen)}" /></label>
        </div>
        <div class="actions">
          <button class="btn primary" type="submit">Save settings</button>
          <button class="btn ghost" type="button" data-reset>Reset field names to defaults</button>
        </div>
      </form>
    </section>

    <section class="card">
      <form id="ai-form">
        <h2>AI auto-tracking</h2>
        <label>Anthropic API key
          <input name="apiKey" type="password" autocomplete="off" spellcheck="false" value="${esc(key)}" placeholder="sk-ant-…" />
        </label>
        <p class="hint">Create a key at <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>.
        Usage is billed to that account. The key is saved only in this browser (never in backups) and is sent only to Anthropic's API.
        Don't save it on a shared computer.</p>
        <div class="row">
          <label>Model
            <select name="model">${Object.entries(MODELS).map(([id, m]) => `<option value="${id}" ${ai.model === id ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select>
          </label>
          <label>Frames per second of play
            <select name="fps">${[[0.5, '0.5 (cheaper, misses more)'], [1, '1 (recommended)'], [2, '2 (most thorough, ~2× cost)']].map(([v, l]) => `<option value="${v}" ${ai.fps == v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          </label>
          <label>Frame size
            <select name="frameWidth">${[[960, '960 px (cheaper)'], [1280, '1280 px (recommended)'], [1920, '1920 px (best for jersey numbers)']].map(([v, l]) => `<option value="${v}" ${ai.frameWidth == v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          </label>
          <label>Budget cap per game ($)<input type="number" name="budget" min="1" step="1" value="${esc(ai.budget)}" /></label>
        </div>
        <div class="actions">
          <button class="btn primary" type="submit">Save AI settings</button>
          <button class="btn" type="button" data-test-key>Test key</button>
          <button class="btn ghost danger" type="button" data-forget-key>Remove key</button>
        </div>
      </form>
    </section>

    <section class="card">
      <h2>Backup &amp; restore</h2>
      <p class="hint">Data is stored in this browser only. Download a backup regularly, and use it to move your data to another computer.</p>
      <div class="actions">
        <button class="btn" data-backup>Download backup</button>
        <label class="btn">Restore from backup<input type="file" accept=".json,application/json" hidden data-restore /></label>
      </div>
    </section>`;

  const form = el.querySelector('#mp-form');
  form.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    s.supplierId = String(fd.get('supplierId') || '').trim();
    s.mpFields = fields.map((f) => ({ key: f.key, name: String(fd.get(`nm_${f.key}`) || '').trim(), enabled: fd.get(`en_${f.key}`) === 'on' }));
    s.periods = Number(fd.get('periods'));
    s.periodLen = Number(fd.get('periodLen'));
    s.otLen = Number(fd.get('otLen'));
    save();
    toast('Settings saved.');
  };
  el.querySelector('[data-reset]').onclick = () => {
    s.mpFields = DEFAULT_MP_FIELDS.map((f) => ({ ...f }));
    save();
    render(el);
  };
  const aiForm = el.querySelector('#ai-form');
  const saveAi = () => {
    const fd = new FormData(aiForm);
    setApiKey(String(fd.get('apiKey') || '').trim());
    s.auto = {
      ...(s.auto || {}),
      model: fd.get('model'),
      fps: Number(fd.get('fps')),
      frameWidth: Number(fd.get('frameWidth')),
      budget: Math.max(1, Number(fd.get('budget')) || DEFAULT_AUTO_SETTINGS.budget),
    };
    save();
  };
  aiForm.onsubmit = (e) => {
    e.preventDefault();
    saveAi();
    toast('AI settings saved.');
  };
  el.querySelector('[data-test-key]').onclick = async () => {
    saveAi();
    try {
      const model = await testKey(s.auto.model);
      toast(`Key works (${model}).`);
    } catch (err) {
      toast(`Key test failed: ${err.message}`, 'warn');
    }
  };
  el.querySelector('[data-forget-key]').onclick = () => {
    setApiKey('');
    render(el);
    toast('API key removed from this browser.');
  };
  el.querySelector('[data-backup]').onclick = () => {
    download(`hoopstracker-backup-${new Date().toISOString().slice(0, 10)}.json`, exportBackup(), 'application/json');
  };
  el.querySelector('[data-restore]').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (!confirm('Replace ALL current data with this backup?')) return;
    try {
      importBackup(await readFile(f));
      toast('Backup restored.');
      rerender();
    } catch (err) {
      toast(err.message, 'warn');
    }
  };
}
