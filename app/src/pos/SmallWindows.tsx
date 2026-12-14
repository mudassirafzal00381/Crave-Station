// The small windows of the order screen: the keys, a note for one line, and
// where items go that were typed for another place.
import { useRef, useState } from 'react';
import type { OrderLine } from '../data/types';
import { useCart } from '../state/cart';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { Modal } from '../ui/Modal';

const KEYS: [string, string][] = [
  ['F1', 'New order'], ['F2', 'Search the menu'], ['F3', 'Tables'], ['F4', 'Pay'], ['F6', 'Takeaway and delivery'],
  ['F8', 'Send to kitchen'], ['F9', 'Kitchen list'], ['1 … 99', 'Quantity of the last item'],
  ['← ↑ ↓ →', 'Move between the items'], ['Enter', 'Add, or confirm'], ['Esc', 'Close or cancel'], ['?', 'This help'],
];

export function HelpWindow({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keyboard keys" onClose={onClose}>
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

export type CustomerNext = 'send' | 'pay' | 'change';
const NEXT: Record<CustomerNext, string> = { send: 'Save and send', pay: 'Save and go to payment', change: 'Save' };

/** A delivery does not go out without a phone number and an address. */
export function CustomerWindow({ then, onDone, onClose }: { then: CustomerNext; onDone: () => void; onClose: () => void }) {
  const cart = useCart.getState();
  const [phone, setPhone] = useState(cart.customerPhone);
  const [address, setAddress] = useState(cart.customerAddress);
  const [tried, setTried] = useState(false);
  const boxes = useRef<HTMLFormElement>(null);
  const phoneError = phone.replace(/\D/g, '').length < 7 ? 'Enter the phone number of the customer' : '';
  const addressError = address.trim() ? '' : 'Enter the delivery address';
  const save = () => {
    if (phoneError || addressError) {
      const inputs = boxes.current!.querySelectorAll('input');
      // Enter after the phone number goes on to the empty address without an error.
      if (phoneError || document.activeElement !== inputs[0]) setTried(true);
      return inputs[phoneError ? 0 : 1]?.focus();
    }
    cart.setField('customerPhone', phone.trim());
    cart.setField('customerAddress', address.trim());
    onDone();
  };
  return (
    <Modal title="Delivery: phone and address" onClose={onClose} footer={<Button variant="primary" size="xl" block onClick={save}>{NEXT[then]}</Button>}>
      <form ref={boxes} className="stack" onSubmit={e => { e.preventDefault(); save(); }}>
        <Field label="Customer phone"><Input inputMode="tel" value={phone} maxLength={30} autoFocus placeholder="03xx xxxxxxx" onChange={e => setPhone(e.target.value)} /></Field>
        {tried && phoneError && <div className="error" role="alert">{phoneError}</div>}
        <Field label="Address"><Input value={address} maxLength={300} placeholder="House, street, area" onChange={e => setAddress(e.target.value)} /></Field>
        {tried && addressError && <div className="error" role="alert">{addressError}</div>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export function MoveWindow({ count, from, to, onGo, onClose }: { count: number; from: string; to: string; onGo: (move: boolean) => void; onClose: () => void }) {
  return (
    <Modal title={`${count} item${count === 1 ? ' is' : 's are'} not sent yet`} onClose={onClose}>
      <div className="stack">
        <p>They belong to {from}.</p>
        <Button variant="primary" size="xl" block onClick={() => onGo(false)}>Keep them for {from}</Button>
        <Button size="xl" block onClick={() => onGo(true)}>Move them to {to}</Button>
      </div>
    </Modal>
  );
}
