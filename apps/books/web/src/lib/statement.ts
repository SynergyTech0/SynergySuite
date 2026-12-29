export type StatementRow = { date: string; amount: number; description: string; reference?: string; externalId?: string };

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export function parseMoney(v: string | undefined): number | null {
  if (v == null) return null;
  let s = v.trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (s.endsWith('-')) {
    neg = !neg;
    s = s.slice(0, -1);
  }
  s = s.replace(/[$,\s]/g, '').replace(/^USD/i, '');
  if (s.startsWith('-')) {
    neg = !neg;
    s = s.slice(1);
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function parseDate(v: string | undefined): string | null {
  if (!v) return null;
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return `${y}-${pad(+m[1])}-${pad(+m[2])}`;
  }
  const t = Date.parse(s);
  if (!Number.isNaN(t)) {
    const d = new Date(t);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  return null;
}

export type ColumnMap = { date: number; description: number; amount: number; debit: number; credit: number; reference: number };

const find = (headers: string[], ...names: RegExp[]) => {
  for (const re of names) {
    const i = headers.findIndex((h) => re.test(h));
    if (i >= 0) return i;
  }
  return -1;
};

export function guessColumns(headers: string[]): ColumnMap {
  const h = headers.map((x) => x.trim().toLowerCase());
  return {
    date: find(h, /^(transaction |posted |post |posting )?date$/, /date/, /created/),
    description: find(h, /^description$/, /merchant/, /payee/, /^name$/, /memo/, /description|details|narrative/),
    amount: find(h, /^amount$/, /^amount \(usd\)$/, /net/, /amount/),
    debit: find(h, /^(debit|withdrawal|money out|charge)s?$/, /debit|withdraw/),
    credit: find(h, /^(credit|deposit|money in|payment)s?$/, /credit|deposit/),
    reference: find(h, /^(id|transaction id|reference|ref|check( number)?|check #)$/, /reference|transaction id/),
  };
}

export function rowsFromCsv(table: string[][], map: ColumnMap, flipSign: boolean): { rows: StatementRow[]; problems: number } {
  const rows: StatementRow[] = [];
  let problems = 0;
  for (const r of table.slice(1)) {
    const date = parseDate(r[map.date]);
    let amount: number | null = null;
    if (map.amount >= 0) amount = parseMoney(r[map.amount]);
    if (amount == null && (map.debit >= 0 || map.credit >= 0)) {
      const out = map.debit >= 0 ? parseMoney(r[map.debit]) : null;
      const inn = map.credit >= 0 ? parseMoney(r[map.credit]) : null;
      if (out != null || inn != null) amount = (inn ? Math.abs(inn) : 0) - (out ? Math.abs(out) : 0);
    }
    if (!date || amount == null) {
      problems++;
      continue;
    }
    rows.push({
      date,
      amount: flipSign ? -amount : amount,
      description: (map.description >= 0 ? r[map.description] : '')?.trim() || '(no description)',
      reference: map.reference >= 0 ? r[map.reference]?.trim() || undefined : undefined,
    });
  }
  return { rows, problems };
}

export function parseOfx(text: string): StatementRow[] {
  const out: StatementRow[] = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  const tag = (b: string, name: string) => {
    const m = b.match(new RegExp(`<${name}>([^<\\r\\n]*)`, 'i'));
    return m ? m[1].trim() : undefined;
  };
  for (const b of blocks) {
    const date = parseDate(tag(b, 'DTPOSTED'));
    const amount = parseMoney(tag(b, 'TRNAMT'));
    if (!date || amount == null) continue;
    const name = tag(b, 'NAME');
    const memo = tag(b, 'MEMO');
    out.push({
      date,
      amount,
      description: [name, memo && memo !== name ? memo : undefined].filter(Boolean).join(' - ') || '(no description)',
      reference: tag(b, 'CHECKNUM') || tag(b, 'REFNUM'),
      externalId: tag(b, 'FITID') ? `ofx:${tag(b, 'FITID')}` : undefined,
    });
  }
  return out;
}

export const isOfx = (name: string, text: string) => /\.(ofx|qfx|qbo)$/i.test(name) || /<OFX>/i.test(text);
