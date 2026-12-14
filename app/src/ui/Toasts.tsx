import { useToasts } from './toast';

export function Toasts() {
  const toasts = useToasts(s => s.toasts);
  const dismiss = useToasts(s => s.dismiss);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className={`toast ${t.kind === 'error' ? 'error' : ''}`}>
          <span className="grow">{t.text}</span>
          {t.undo && <button type="button" className="btn btn-accent" onClick={() => { t.undo!(); dismiss(t.id); }}>Undo</button>}
        </div>
      ))}
    </div>
  );
}
