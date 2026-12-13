// Switches messages on this phone on or off, and offers to install the app.
import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { sendTestPush } from '../data/owner';
import { disablePush, enablePush, isIos, isStandalone, pushState, type PushState } from '../lib/push';
import { Button } from './Button';
import { toast, toastError } from './toast';

const TEXT: Record<PushState, string> = {
  on: 'This device gets a message for every void, refund, large discount, cash shortage, wrong sign-in series and failed backup.',
  off: 'Get a message for every void, refund, large discount, cash shortage, wrong sign-in series and failed backup, even when this page is closed.',
  blocked: 'Messages are blocked for this site in the settings of the browser or phone.',
  not_set_up: 'Messages are not switched on on the server yet. The alerts above work without them.',
  install: 'On an iPhone, messages work only after the app is added to the home screen.',
  unsupported: 'This browser cannot show messages. The alerts above work without them.',
};

interface InstallEvent extends Event { prompt(): Promise<unknown> }

export function PhoneMessages() {
  const [state, setState] = useState<PushState | null>(null);
  const [install, setInstall] = useState<InstallEvent | null>(null);
  useEffect(() => {
    let alive = true;
    pushState().then(s => { if (alive) setState(s); }, () => { if (alive) setState('unsupported'); });
    const offer = (e: Event) => { e.preventDefault(); setInstall(e as InstallEvent); };
    window.addEventListener('beforeinstallprompt', offer);
    return () => { alive = false; window.removeEventListener('beforeinstallprompt', offer); };
  }, []);
  const change = useMutation({ mutationFn: () => (state === 'on' ? disablePush() : enablePush()), onSuccess: setState, onError: toastError });
  const test = useMutation({ mutationFn: sendTestPush, onSuccess: n => toast(n ? 'Test message sent' : 'No device is registered'), onError: toastError });
  return (
    <section className="card stack" aria-label="This phone">
      <h2>This phone</h2>
      {!isStandalone() && (install
        ? <Button block onClick={() => { void install.prompt(); setInstall(null); }}>Install as an app</Button>
        : <p className="small muted">{isIos() ? 'To install: tap Share, then “Add to Home Screen”.' : 'To install: open the browser menu and choose “Install app” or “Add to home screen”.'}</p>)}
      {state && <p className="small">{TEXT[state]}</p>}
      {(state === 'on' || state === 'off') && (
        <div className="row wrap">
          <Button className="grow" busy={change.isPending} onClick={() => change.mutate()}>{state === 'on' ? 'Switch messages off' : 'Switch messages on'}</Button>
          {state === 'on' && <Button className="grow" busy={test.isPending} onClick={() => test.mutate()}>Send a test</Button>}
        </div>
      )}
    </section>
  );
}
