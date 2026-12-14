// Staff accounts (owner / manager) through the crave-auth Edge Function:
// create a staff member with a PIN, change name or role, reset a PIN, switch an
// account on/off.
// Accounts are never deleted. Every change is written to audit_log by the function.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import type { Role } from '../data/types';
import { isValidPin, isValidUsername, manageableRoles, roleLabel } from '../lib/roles';
import { callAuthFunction, check, supabase } from '../lib/supabase';
import { Button } from '../ui/Button';
import { Field, Input, Select } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { QueryState } from '../ui/QueryState';
import { StaffNav } from '../ui/SubNav';
import { toast, toastError } from '../ui/toast';
import { Table } from '../ui/Table';

interface StaffRow { user_id: string; username: string; name: string; role: string; active: boolean }

export default function StaffPage() {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const staff = useQuery({
    queryKey: ['staff'],
    queryFn: async () => check(await supabase.from('profiles').select('user_id, username, name, role, active').order('role')) as StaffRow[],
  });
  const roles = profile ? manageableRoles(profile.role) : [];
  const [form, setForm] = useState({ username: '', name: '', role: (roles.includes('cashier') ? 'cashier' : roles[0]) as Role, pin: '' });
  const [resetFor, setResetFor] = useState<StaffRow | null>(null);
  const [newPin, setNewPin] = useState('');
  const [change, setChange] = useState<StaffRow | null>(null);
  const done = (msg: string) => { toast(msg); void qc.invalidateQueries({ queryKey: ['staff'] }); };

  const create = useMutation({
    mutationFn: () => {
      const username = form.username.trim().toLowerCase();
      if (!isValidUsername(username)) throw new Error('Username: 3–32 small letters, digits, . _ -');
      if (!form.name.trim()) throw new Error('Name is required');
      if (!isValidPin(form.pin)) throw new Error('PIN must be 4 to 8 digits');
      return callAuthFunction('create_staff', { username, name: form.name.trim(), role: form.role, pin: form.pin });
    },
    onSuccess: () => { done('Staff member created ✓'); setForm({ ...form, username: '', name: '', pin: '' }); },
    onError: toastError,
  });
  const setActive = useMutation({
    mutationFn: (s: StaffRow) => callAuthFunction('set_active', { user_id: s.user_id, active: !s.active }),
    onSuccess: () => done('Saved ✓'), onError: toastError,
  });
  const resetPin = useMutation({
    mutationFn: () => {
      if (!isValidPin(newPin)) throw new Error('PIN must be 4 to 8 digits');
      return callAuthFunction('reset_pin', { user_id: resetFor!.user_id, pin: newPin });
    },
    onSuccess: () => { done('PIN changed ✓'); setResetFor(null); setNewPin(''); }, onError: toastError,
  });
  const update = useMutation({
    mutationFn: () => {
      if (!change!.name.trim()) throw new Error('Name is required');
      return callAuthFunction('update_staff', { user_id: change!.user_id, name: change!.name.trim(), role: change!.role });
    },
    onSuccess: () => { done('Saved ✓'); setChange(null); }, onError: toastError,
  });

  return (
    <div className="stack">
      <h1>Staff</h1>
      <StaffNav />
      <div className="card stack">
        <h2>Add a sign-in account</h2>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', alignItems: 'end' }}>
          <Field label="Username (for sign-in)"><Input value={form.username} autoCapitalize="none" onChange={e => setForm({ ...form, username: e.target.value })} /></Field>
          <Field label="Full name"><Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Role">
            <Select value={form.role} onChange={e => setForm({ ...form, role: e.target.value as Role })}>
              {roles.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
            </Select>
          </Field>
          <Field label="PIN (4–8 digits)"><Input type="password" inputMode="numeric" autoComplete="new-password" value={form.pin} onChange={e => setForm({ ...form, pin: e.target.value })} /></Field>
          <Button variant="primary" size="lg" busy={create.isPending} onClick={() => create.mutate()}>Create</Button>
        </div>
      </div>
      <QueryState isLoading={staff.isLoading} error={staff.error}>
        <div className="card"><Table>
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {(staff.data ?? []).map(s => {
              const canManage = roles.includes(s.role as Role);
              return (
                <tr key={s.user_id}>
                  <td>{s.name}</td><td>{s.username}</td><td>{roleLabel(s.role as Role)}</td>
                  <td>{s.active ? <span className="badge badge-green">Active</span> : <span className="badge">Off</span>}</td>
                  <td className="right">{canManage && <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <Button onClick={() => setChange(s)}>Change</Button>
                    <Button onClick={() => setResetFor(s)}>Reset PIN</Button>
                    <Button variant={s.active ? 'danger' : 'success'} onClick={() => setActive.mutate(s)}>{s.active ? 'Switch off' : 'Switch on'}</Button>
                  </div>}</td>
                </tr>
              );
            })}
          </tbody>
        </Table></div>
      </QueryState>
      {change && (
        <Modal title={`Change ${change.username}`} onClose={() => setChange(null)}>
          <div className="stack">
            <Field label="Name"><Input value={change.name} maxLength={80} onChange={e => setChange({ ...change, name: e.target.value })} /></Field>
            <Field label="New role">
              <Select value={change.role} onChange={e => setChange({ ...change, role: e.target.value })}>{roles.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}</Select>
            </Field>
            <Button variant="primary" size="lg" busy={update.isPending} onClick={() => update.mutate()}>Save changes</Button>
          </div>
        </Modal>
      )}
      {resetFor && (
        <Modal title={`New PIN for ${resetFor.name || resetFor.username}`} onClose={() => setResetFor(null)}>
          <div className="stack">
            <Field label="New PIN (4–8 digits)"><Input type="password" inputMode="numeric" autoComplete="new-password" value={newPin} onChange={e => setNewPin(e.target.value)} /></Field>
            <Button variant="primary" size="lg" busy={resetPin.isPending} onClick={() => resetPin.mutate()}>Save PIN</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
