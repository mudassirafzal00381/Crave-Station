// Prints receipt / kitchen ticket HTML. In a browser or PWA this opens the
// system print dialog through a hidden iframe (choose the 80 mm thermal printer
// there). Inside the desktop program (folder /desktop, window.api) it prints
// silently on the printer chosen for this device.

interface PrinterInfo { name: string; isDefault?: boolean }
interface DesktopBridge {
  getPrinters?: () => Promise<PrinterInfo[]>;
  printReceipt?: (html: string, opts: { silent: boolean; deviceName?: string }) => Promise<{ ok: boolean; error?: string } | undefined>;
}
const bridge = () => (window as unknown as { api?: DesktopBridge }).api;

/** True in the desktop program: no dialog appears. */
export const printsSilently = () => !!bridge()?.printReceipt;
export const listPrinters = async (): Promise<PrinterInfo[]> => (await bridge()?.getPrinters?.()) ?? [];

/** 'receipt', 'kitchen', or a station of the kitchen; a station without its own printer uses the kitchen printer. */
export type PrintTarget = 'receipt' | 'kitchen' | `kitchen_${number}`;
const KEY = 'crave_printer_';
export const printerFor = {
  get: (t: PrintTarget) => localStorage.getItem(KEY + t) ?? '',
  set: (t: PrintTarget, name: string) => (name ? localStorage.setItem(KEY + t, name) : localStorage.removeItem(KEY + t)),
};

/** Does this PC print the kitchen tickets? after: the newest ticket when that was switched on. */
const QUEUE_KEY = 'crave_kitchen_queue';
export interface QueueSetting { after: number; skip: number[] }
export const kitchenQueue = {
  get(): QueueSetting | null {
    try {
      const v = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? 'null') as Partial<QueueSetting> | null;
      return v && Number.isFinite(v.after) ? { after: Number(v.after), skip: Array.isArray(v.skip) ? v.skip.map(Number) : [] } : null;
    } catch { return null; }
  },
  set: (v: QueueSetting | null) => (v ? localStorage.setItem(QUEUE_KEY, JSON.stringify(v)) : localStorage.removeItem(QUEUE_KEY)),
};

export async function printHtml(html: string, target: PrintTarget = 'receipt'): Promise<void> {
  const api = bridge();
  if (api?.printReceipt) {
    const name = printerFor.get(target) || (target.startsWith('kitchen') ? printerFor.get('kitchen') : '');
    const r = await api.printReceipt(html, { silent: true, deviceName: name || undefined });
    if (r && !r.ok) throw new Error(`The printer did not print: ${r.error || 'unknown problem'}`);
    return;
  }
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  frame.srcdoc = html;
  document.body.appendChild(frame);
  await new Promise<void>(resolve => {
    frame.onload = () => resolve();
    setTimeout(resolve, 1500);
  });
  try {
    // No focus() on the hidden frame: the keys of the till would go there and do nothing.
    frame.contentWindow?.print();
    window.focus();
  } finally {
    setTimeout(() => frame.remove(), 60_000);
  }
}
