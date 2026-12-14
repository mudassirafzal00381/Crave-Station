import { useRef, type ReactNode } from 'react';
import { useLayer } from './useLayer';

/** A panel that slides over one side of the screen; on a phone it takes the whole width. */
export function Drawer({ title, side, onClose, children, footer }: { title: string; side: 'left' | 'right' | 'bottom'; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayer(ref, onClose);
  return (
    <div className="modal-backdrop drawer-backdrop" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`drawer drawer-${side}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Close ✕</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
