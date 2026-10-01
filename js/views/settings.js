import { state, save, exportBackup, importBackup } from '../store.js';
import { esc, download, readFile, toast } from '../util.js';
import { resolveMpFields, DEFAULT_MP_FIELDS, JERSEY_FIELD } from '../maxpreps.js';
import { STAT_COLUMNS } from '../stats.js';
import { render as rerender } from '../app.js';

const LABELS = Object.fromEntries(STAT_COLUMNS.map((c) => [c.key, `${c.label} — ${c.title}`]));

export function render(el) {
  const s = state.settings;
  const fields = resolveMpFields(s.mpFields);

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
