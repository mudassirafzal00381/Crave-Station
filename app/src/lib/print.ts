// Prints receipt / KOT HTML. In a browser or PWA this opens the system print
// dialog through a hidden iframe (choose the 80 mm thermal printer there).
// Inside the Electron wrapper (window.api.printReceipt) it prints silently.

interface ElectronBridge { printReceipt?: (html: string, opts: { silent: boolean; deviceName?: string }) => Promise<unknown> }

export async function printHtml(html: string, kind: 'receipt' | 'kitchen' = 'receipt'): Promise<void> {
  const bridge = (window as unknown as { api?: ElectronBridge }).api;
  if (bridge?.printReceipt) {
    const device = localStorage.getItem(`crave_printer_${kind}`) || undefined;
    await bridge.printReceipt(html, { silent: true, deviceName: device });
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
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
  } finally {
    setTimeout(() => frame.remove(), 60_000);
  }
}
