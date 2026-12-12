// CSV files for the stock import. Reading only splits the file into named
// cells; every check (names, sizes, units, numbers) is made by the database
// (import_stock_file), so the rules are in one place.
import type { MenuData } from '../data/types';

export type ImportKind = 'ingredients' | 'recipes';
export const COLUMNS: Record<ImportKind, string[]> = {
  ingredients: ['name', 'unit', 'category', 'min_level', 'average_cost', 'opening_stock'],
  recipes: ['type', 'name', 'size', 'ingredient', 'quantity', 'unit'],
};
const REQUIRED: Record<ImportKind, string[]> = {
  ingredients: ['name', 'unit'],
  recipes: ['type', 'name', 'size', 'ingredient', 'quantity', 'unit'],
};

/** Splits CSV text into cells: quotes, doubled quotes, line breaks in quotes; "," or ";" (Excel). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.slice(0, src.search(/\r|\n|$/));
  const sep = !firstLine.includes(',') && firstLine.includes(';') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => { row.push(cell); rows.push(row); row = []; cell = ''; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) endRow();
  return rows;
}

export type ImportRow = { row: number } & Record<string, string | number>;

/** File text → rows for the database. `row` is the line as Excel numbers it. */
export function readImport(kind: ImportKind, text: string): ImportRow[] {
  const [head, ...body] = parseCsv(text);
  const names = (head ?? []).map(h => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const missing = REQUIRED[kind].filter(c => !names.includes(c));
  if (missing.length) throw new Error(`This is not the ${kind} file: the first line has no column ${missing.map(m => `"${m}"`).join(', ')}. Use the template.`);
  // A column nobody reads is a typing mistake, or the other file.
  const unknown = names.filter(n => n && !COLUMNS[kind].includes(n));
  if (unknown.length) throw new Error(`This is not the ${kind} file: the column ${unknown.map(u => `"${u}"`).join(', ')} is not known. Use the template.`);
  const rows = body.flatMap((cells, i) => {
    const r: ImportRow = { row: i + 2 };
    for (const c of COLUMNS[kind]) { const at = names.indexOf(c); if (at >= 0) r[c] = (cells[at] ?? '').trim(); }
    // Lines not filled in yet: empty, or (menu template) without ingredient and quantity.
    const blank = kind === 'recipes' ? !r.ingredient && !r.quantity : COLUMNS[kind].every(c => !r[c]);
    return blank ? [] : [r];
  });
  if (!rows.length) throw new Error('The file has no filled lines');
  return rows;
}

export function toCsv(rows: (string | number)[][]): string {
  return rows.map(r => r.map(c => (/[",;\r\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(',')).join('\r\n') + '\r\n';
}

export const emptyTemplate = (kind: ImportKind) => toCsv([COLUMNS[kind]]);

/** Recipe file with every item, size and extra of the menu; copy a line for each further ingredient. */
export function menuTemplate(menu: MenuData): string {
  return toCsv([
    COLUMNS.recipes,
    ...menu.items.flatMap(i => (i.variants.length ? i.variants.map(v => v.code) : ['']).map(size => ['item', i.name, size, '', '', ''])),
    ...menu.modifierGroups.filter(g => g.active).flatMap(g => g.options.filter(o => o.active).map(o => ['extra', `${g.name}: ${o.name}`, '', '', '', ''])),
  ]);
}

/** Saves text as a file on this device; the BOM makes Excel read it as UTF-8. */
export function downloadCsv(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
