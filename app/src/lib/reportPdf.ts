// A report as a PDF (A4), made on the device with pdf-lib. Loaded on demand.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { cellText, isNumber, rangeText, shownColumns, timeText, type Column, type Report, type Section } from './report';

export interface ReportBrand { name: string; address: string; currencySymbol: string; timezone: string; /** PNG as a data: address. */ logo?: string }

const INK = rgb(0.1, 0.1, 0.12), MUTED = rgb(0.4, 0.4, 0.44), LINE = rgb(0.8, 0.8, 0.83), HEAD = rgb(0.92, 0.92, 0.94), STRIPE = rgb(0.97, 0.97, 0.98);
const MARGIN = 36, PAD = 4, LEAD = 1.25;

/** The built-in PDF fonts know Latin letters only; anything else becomes '?'. */
export function pdfSafe(text: string, font: PDFFont): string {
  const known = new Set(font.getCharacterSet());
  return Array.from(text.replace(/→/g, '>').replace(/−/g, '-').replace(/\s+/g, ' '), ch => (known.has(ch.codePointAt(0)!) ? ch : '?')).join('');
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (let word of text.split(' ')) {
    const next = line ? line + ' ' + word : word;
    if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
    if (line) out.push(line);
    // A single word wider than the column is cut into pieces.
    while (font.widthOfTextAtSize(word, size) > width && word.length > 1) {
      let n = word.length;
      while (n > 1 && font.widthOfTextAtSize(word.slice(0, n), size) > width) n--;
      out.push(word.slice(0, n));
      word = word.slice(n);
    }
    line = word;
  }
  out.push(line);
  return out;
}

/** Widths that fit the page: numbers get what they need, text columns share the rest. */
function columnWidths(s: Section, cols: Column[], text: (r: Record<string, unknown>, c: Column) => string, bold: PDFFont, size: number, total: number): number[] {
  const need = cols.map(c => {
    const rows = [...s.rows.slice(0, 400), ...(s.total ? [s.total] : [])];
    const body = Math.max(0, ...rows.map(r => bold.widthOfTextAtSize(text(r, c), size)));
    const head = Math.max(...pdfSafe(c.label, bold).split(' ').map(w => bold.widthOfTextAtSize(w, size)));
    return { number: c.type !== 'text', min: Math.max(head, c.type === 'text' ? Math.min(body, 46) : body) + PAD * 2 + 0.5, max: Math.max(body, head) + PAD * 2 + 0.5 };
  });
  const min = need.reduce((a, n) => a + n.min, 0);
  if (min >= total) return need.map(n => (n.min * total) / min);
  const wish = need.reduce((a, n) => a + (n.max - n.min), 0);
  const spare = total - min;
  if (wish > spare) return need.map(n => n.min + ((n.max - n.min) * spare) / wish);
  return need.map(n => n.max + (spare - wish) / need.length);
}

export async function reportPdf(report: Report, brand: ReportBrand): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(`${report.title}, ${rangeText(report.from, report.to)}`);
  doc.setAuthor(brand.name);
  doc.setCreator(`${brand.name} POS`);

  const wide = report.sections.some(s => shownColumns(s).length > 7);
  const size: [number, number] = wide ? [841.89, 595.28] : [595.28, 841.89];
  const inner = size[0] - MARGIN * 2;
  let page!: PDFPage;
  let y = 0;
  const newPage = () => { page = doc.addPage(size); y = size[1] - MARGIN; };
  const write = (t: string, x: number, f: PDFFont, s: number, color = INK) => page.drawText(pdfSafe(t, f), { x, y: y - s, size: s, font: f, color });

  newPage();
  if (brand.logo?.startsWith('data:image/png')) {
    const pic = await doc.embedPng(brand.logo);
    const height = 40, width = (pic.width * height) / pic.height;
    page.drawImage(pic, { x: size[0] - MARGIN - width, y: y - height, width, height });
  }
  write(brand.name, MARGIN, bold, 11, MUTED); y -= 17;
  write(report.title, MARGIN, bold, 18); y -= 25;
  write(rangeText(report.from, report.to), MARGIN, font, 11); y -= 16;
  write(`Amounts in ${brand.currencySymbol.replace(/\.$/, '')}. Made on ${timeText(report.generated_at, brand.timezone)}${brand.address ? '. ' + brand.address : ''}`, MARGIN, font, 8.5, MUTED); y -= 14;
  for (const n of report.notes) for (const l of wrap(pdfSafe(n, font), font, 8.5, inner)) { write(l, MARGIN, font, 8.5, MUTED); y -= 11; }
  y -= 8;

  for (const s of report.sections) {
    const cols = shownColumns(s);
    const fs = cols.length > 11 ? 7 : cols.length > 7 ? 7.8 : 9;
    const text = (r: Record<string, unknown>, c: Column) => pdfSafe(cellText(r[c.key] as never, c.type, brand.timezone), font);
    const widths = columnWidths(s, cols, text, bold, fs, inner);
    const row = (cells: string[], f: PDFFont, fill: ReturnType<typeof rgb> | null, limit: number) => {
      const lines = cells.map((c, i) => {
        const l = wrap(c, f, fs, widths[i]! - PAD * 2);
        return l.length > limit ? [...l.slice(0, limit - 1), l[limit - 1]!.slice(0, -2) + '...'] : l;
      });
      const h = Math.max(...lines.map(l => l.length)) * fs * LEAD + PAD * 1.6;
      return { h, draw: () => {
        if (fill) page.drawRectangle({ x: MARGIN, y: y - h, width: inner, height: h, color: fill });
        let x = MARGIN;
        lines.forEach((l, i) => {
          l.forEach((t, n) => page.drawText(t, {
            x: isNumber(cols[i]!.type) ? x + widths[i]! - PAD - f.widthOfTextAtSize(t, fs) : x + PAD,
            y: y - PAD * 0.8 - fs - n * fs * LEAD + 1, size: fs, font: f, color: INK,
          }));
          x += widths[i]!;
        });
        page.drawLine({ start: { x: MARGIN, y: y - h }, end: { x: MARGIN + inner, y: y - h }, thickness: 0.5, color: LINE });
        y -= h;
      } };
    };
    const head = row(cols.map(c => pdfSafe(c.label, bold)), bold, HEAD, 3);
    if (y - 20 - head.h - 30 < MARGIN + 14) newPage();
    write(s.title, MARGIN, bold, 12); y -= 18;
    head.draw();
    if (!s.rows.length) { y -= 3; write('Nothing in these days', MARGIN + PAD, font, fs + 1, MUTED); y -= 16; }
    const body = s.rows.map((r, i) => row(cols.map(c => text(r, c)), font, i % 2 ? STRIPE : null, 6));
    if (s.total) body.push(row(cols.map((c, i) => (i === 0 && s.total![c.key] == null ? 'Total' : text(s.total!, c))), bold, HEAD, 2));
    for (const b of body) {
      if (y - b.h < MARGIN + 14) { newPage(); head.draw(); }
      b.draw();
    }
    y -= 18;
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const t = `Page ${i + 1} of ${pages.length}`;
    p.drawText(pdfSafe(`${brand.name} - ${report.title}`, font), { x: MARGIN, y: 22, size: 8, font, color: MUTED });
    p.drawText(t, { x: size[0] - MARGIN - font.widthOfTextAtSize(t, 8), y: 22, size: 8, font, color: MUTED });
  });
  return doc.save();
}
