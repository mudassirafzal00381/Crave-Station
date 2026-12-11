import { useToasts } from './toast';

export function Toasts() {
  const toasts = useToasts(s => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map(t => <div key={t.id} className={`toast ${t.kind === 'error' ? 'error' : ''}`}>{t.text}</div>)}
    </div>
  );
}
