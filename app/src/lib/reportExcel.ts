// A report as an Excel file, made on the device with exceljs. Loaded on demand.
// Numbers are real numbers and days are real dates, so the owner can go on
// calculating with them. Text is written as text: a name that starts with '='
// never becomes a formula.
import ExcelJS from 'exceljs';
import { cellText, isNumber, rangeText, shownColumns, timeText, wallClock, type Cell, type ColumnType, type Report } from './report';
import type { ReportBrand } from './reportPdf';

const FORMAT: Record<ColumnType, string | undefined> = {
  text: undefined, date: 'dd mmm yyyy', month: 'mmm yyyy', time: 'dd mmm yyyy hh:mm', int: '#,##0', qty: '#,##0.###', money: '#,##0.00', percent: '0.0"%"',
};

export function excelValue(v: Cell, type: ColumnType, timeZone: string): string | number | Date | null {
  if (v === null || v === undefined || v === '') return null;
  if (isNumber(type)) return Number(v);
  if (type === 'date' || type === 'month') return new Date(String(v).slice(0, 10) + 'T00:00:00Z');
  if (type === 'time') {
    const c = wallClock(String(v), timeZone);
    return c && new Date(Date.UTC(c[0], c[1] - 1, c[2], c[3], c[4]));
  }
  return String(v);
}

export async function reportExcel(report: Report, brand: ReportBrand): Promise<ArrayBuffer> {
  const book = new ExcelJS.Workbook();
  book.creator = `${brand.name} POS`;
  book.created = new Date(report.generated_at);
  const used = new Set<string>();
  for (const s of report.sections) {
    let name = (report.sections.length === 1 ? report.title : s.title).replace(/[\\/*?:[\]]/g, ' ').slice(0, 31).trim();
    while (used.has(name.toLowerCase())) name = name.slice(0, 28) + ' 2';
    used.add(name.toLowerCase());
    const cols = shownColumns(s);
    const sheet = book.addWorksheet(name, { pageSetup: { paperSize: 9, orientation: cols.length > 7 ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    const intro = [brand.name, `${report.title}${report.sections.length > 1 ? ': ' + s.title : ''}`, rangeText(report.from, report.to),
      `Amounts in ${brand.currencySymbol.replace(/\.$/, '')}. Made on ${timeText(report.generated_at, brand.timezone)}`, ...report.notes];
    intro.forEach((t, i) => {
      const c = sheet.getCell(i + 1, 1);
      c.value = t;
      c.font = i === 1 ? { bold: true, size: 14 } : { size: 10, bold: i === 0, color: { argb: 'FF55555C' } };
    });
    const top = intro.length + 2;
    cols.forEach((c, i) => {
      const cell = sheet.getCell(top, i + 1);
      cell.value = c.label;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9E9EE' } };
      cell.alignment = { horizontal: isNumber(c.type) ? 'right' : 'left', vertical: 'middle', wrapText: true };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FF9A9AA3' } } };
      const longest = Math.max(c.label.length, ...s.rows.slice(0, 500).map(r => cellText(r[c.key], c.type, brand.timezone).length), s.total ? cellText(s.total[c.key], c.type, brand.timezone).length : 0);
      sheet.getColumn(i + 1).width = Math.min(Math.max(longest + (c.type === 'money' ? 5 : 3), 9), 60);
    });
    const put = (rowNo: number, r: Record<string, Cell>, total: boolean) => cols.forEach((c, i) => {
      const cell = sheet.getCell(rowNo, i + 1);
      cell.value = total && i === 0 && r[c.key] == null ? 'Total' : excelValue(r[c.key], c.type, brand.timezone);
      const format = FORMAT[c.type];
      if (format) cell.numFmt = format;
      if (total) { cell.font = { bold: true }; cell.border = { top: { style: 'thin', color: { argb: 'FF9A9AA3' } } }; }
    });
    s.rows.forEach((r, i) => put(top + 1 + i, r, false));
    if (s.total) put(top + 1 + s.rows.length, s.total, true);
    if (s.rows.length) sheet.autoFilter = { from: { row: top, column: 1 }, to: { row: top + s.rows.length, column: cols.length } };
    sheet.views = [{ state: 'frozen', ySplit: top }];
  }
  return (await book.xlsx.writeBuffer()) as ArrayBuffer;
}
