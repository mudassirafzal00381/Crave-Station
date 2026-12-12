// The decisions of the desktop program, without Electron, so that they can be tested.
'use strict';

const DEFAULT_URL = 'https://crave-station.vercel.app';

/** Address of the app: --url=… or CRAVE_APP_URL (for a test version), otherwise the live one. Only https, or this PC. */
function appUrl(fromEnv, argv = []) {
  const arg = argv.find(a => a.startsWith('--url='));
  const wanted = arg ? arg.slice(6) : fromEnv;
  if (!wanted) return DEFAULT_URL;
  try {
    const u = new URL(wanted);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) return u.href;
  } catch { /* not an address */ }
  return DEFAULT_URL;
}

function sameOrigin(a, b) {
  try { return new URL(a).origin === new URL(b).origin; } catch { return false; }
}

/** 80 mm roll, no margins, no question. */
function printOptions(deviceName) {
  return { silent: true, printBackground: true, margins: { marginType: 'none' }, ...(deviceName ? { deviceName } : {}) };
}

/** The kitchen screen keeps itself awake; nothing else (camera, location, …) is allowed. */
const mayAsk = (permission) => permission === 'screen-wake-lock';

module.exports = { DEFAULT_URL, appUrl, sameOrigin, printOptions, mayAsk };
