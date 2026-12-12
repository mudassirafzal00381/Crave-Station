// Short alert sounds, made by the browser itself (works offline). A browser
// stays silent until the page was touched once; soundReady() tells the screen.
let ctx: AudioContext | null = null;

function context(): AudioContext | null {
  try { ctx ??= new AudioContext(); } catch { return null; }
  return ctx;
}

/** Call from a tap. Resolves to true when sounds can be heard from now on. */
export async function enableSound(): Promise<boolean> {
  await context()?.resume().catch(() => undefined);
  return soundReady();
}
export const soundReady = () => context()?.state === 'running';

const TUNES = { order: [880, 1175, 880, 1175], ready: [659, 988], cancel: [440, 330, 440, 330] };

export function chime(tune: keyof typeof TUNES): void {
  const c = context();
  if (c?.state !== 'running') return;
  TUNES[tune].forEach((freq, i) => {
    const at = c.currentTime + i * 0.22;
    const osc = c.createOscillator();
    const vol = c.createGain();
    osc.type = 'square';
    osc.frequency.value = freq;
    vol.gain.setValueAtTime(0.35, at);
    vol.gain.exponentialRampToValueAtTime(0.001, at + 0.2);
    osc.connect(vol).connect(c.destination);
    osc.start(at);
    osc.stop(at + 0.2);
  });
}
