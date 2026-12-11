import type { ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'accent' | 'success' | 'danger' | 'ghost' | 'default';
type Size = 'md' | 'lg' | 'xl';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant; size?: Size; block?: boolean; selected?: boolean; busy?: boolean;
}

/** Touch-friendly button: 48px minimum, 60px (lg) / 72px (xl) for main actions. */
export function Button({ variant = 'default', size = 'md', block, selected, busy, className = '', children, disabled, type = 'button', ...rest }: ButtonProps) {
  const cls = ['btn', variant !== 'default' && `btn-${variant}`, size !== 'md' && `btn-${size}`, block && 'btn-block',
    selected && 'btn-selected', className].filter(Boolean).join(' ');
  return (
    <button type={type} className={cls} disabled={disabled || busy} aria-pressed={selected} aria-busy={busy || undefined} {...rest}>
      {busy ? '…' : children}
    </button>
  );
}
