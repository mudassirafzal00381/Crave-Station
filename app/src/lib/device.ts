// The name this tablet or PC has in the audit log. Set once per device
// (Business screen); until then a short random name is used.
const KEY = 'crave.device';

export function deviceLabel(): string {
  try {
    let v = localStorage.getItem(KEY);
    if (!v) {
      v = 'Device ' + crypto.randomUUID().slice(0, 4).toUpperCase();
      localStorage.setItem(KEY, v);
    }
    return v;
  } catch { return ''; }
}

export function setDeviceLabel(name: string): void {
  const v = name.trim().slice(0, 60);
  if (v) localStorage.setItem(KEY, v);
}
