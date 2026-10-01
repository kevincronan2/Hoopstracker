// Minimal RFC 4180 CSV helpers.

export function toCsv(rows) {
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

function cell(v) {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const HEADER_ALIASES = {
  number: ['#', 'no', 'no.', 'num', 'number', 'jersey', 'jersey #', 'jersey number'],
  first: ['first', 'first name', 'firstname', 'fname'],
  last: ['last', 'last name', 'lastname', 'lname', 'surname'],
  name: ['name', 'player', 'full name', 'athlete'],
  grade: ['grade', 'gr', 'class', 'yr', 'year'],
  pos: ['pos', 'position', 'positions'],
  height: ['ht', 'height'],
};

/** Parse a roster CSV (e.g. one exported from MaxPreps or a spreadsheet) into player objects. */
export function parseRosterCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const idx = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    idx[field] = header.findIndex((h) => aliases.includes(h));
  }
  const hasHeader = Object.values(idx).some((i) => i >= 0);
  const body = hasHeader ? rows.slice(1) : rows;
  if (!hasHeader) Object.assign(idx, { number: 0, first: 1, last: 2, name: -1, grade: 3, pos: 4, height: 5 });
  const at = (r, i) => (i >= 0 && r[i] != null ? r[i].trim() : '');

  return body.map((r) => {
    let first = at(r, idx.first);
    let last = at(r, idx.last);
    if (!first && !last && idx.name >= 0) {
      const full = at(r, idx.name);
      if (full.includes(',')) [last, first] = full.split(',').map((s) => s.trim());
      else {
        const parts = full.split(/\s+/);
        first = parts.shift() || '';
        last = parts.join(' ');
      }
    }
    return {
      number: at(r, idx.number).replace(/^#/, ''),
      first,
      last,
      grade: at(r, idx.grade),
      pos: at(r, idx.pos),
      height: at(r, idx.height),
    };
  }).filter((p) => p.first || p.last || p.number);
}
