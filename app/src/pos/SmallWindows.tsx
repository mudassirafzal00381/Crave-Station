// The small windows of the order screen: the keys, a note for one line, and
// where items go that were typed for another place.
import { useState } from 'react';
import type { OrderLine } from '../data/types';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { Modal } from '../ui/Modal';

const KEYS: [string, string][] = [
  ['F1', 'New order — Naya order'], ['F2', 'Search the menu — Talash'], ['F3', 'Tables — Tables ka naqsha'], ['F4', 'Pay — Paise lein'],
  ['F8', 'Send to kitchen — Kitchen bhejein'], ['F9', 'Kitchen list — Kitchen ki list'], ['1 … 99', 'Quantity of the last item — Aakhri cheez ki tadaad'],
  ['← ↑ ↓ →', 'Move between the items — Cheezon mein chalein'], ['Enter', 'Add, or confirm — Add ya confirm'], ['Esc', 'Close or cancel — Band karein'], ['?', 'This help — Yeh madad'],
];

export function HelpWindow({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keys — Keyboard ke button" onClose={onClose}>
      <dl className="key-list">{KEYS.map(([k, text]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{text}</dd></div>)}</dl>
    </Modal>
  );
}

export function NoteWindow({ line, onDone, onClose }: { line: OrderLine; onDone: (note: string) => void; onClose: () => void }) {
  const [note, setNote] = useState(line.note ?? '');
  return (
    <Modal title={line.name} onClose={onClose} footer={<Button variant="primary" size="xl" block onClick={() => onDone(note.trim())}>Save</Button>}>
      <form onSubmit={e => { e.preventDefault(); onDone(note.trim()); }}>
        <Field label="Note for the kitchen (optional)"><Input value={note} maxLength={120} autoFocus placeholder="no onions, well done …" onChange={e => setNote(e.target.value)} /></Field>
      </form>
    </Modal>
  );
}

export function MoveWindow({ count, from, to, onGo, onClose }: { count: number; from: string; to: string; onGo: (move: boolean) => void; onClose: () => void }) {
  return (
    <Modal title={`${count} item${count === 1 ? ' is' : 's are'} not sent yet`} onClose={onClose}>
      <div className="stack">
        <p>They belong to {from}. — Yeh cheezein abhi kitchen nahi gayin.</p>
        <Button variant="primary" size="xl" block onClick={() => onGo(false)}>Keep them for {from}</Button>
        <Button size="xl" block onClick={() => onGo(true)}>Move them to {to}</Button>
      </div>
    </Modal>
  );
}
