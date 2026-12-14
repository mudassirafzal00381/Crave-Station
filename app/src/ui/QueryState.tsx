import type { ReactNode } from 'react';
import { explain } from '../lib/errors';

/** Grey blocks in the shape of the content, instead of an empty screen. */
export function Skeleton({ blocks = 6 }: { blocks?: number }) {
  return (
    <div className="skeleton" role="status" aria-label="Loading…">
      {Array.from({ length: blocks }, (_, i) => <span key={i} />)}
    </div>
  );
}

/** Loading / error / content for a React Query result. */
export function QueryState({ isLoading, error, onRetry, children }: { isLoading: boolean; error: unknown; onRetry?: () => void; children: ReactNode }) {
  if (isLoading) return <Skeleton />;
  if (error) {
    return (
      <div className="error-box row between wrap" role="alert">
        <span className="grow">Could not load — Load nahi hua: {explain(error)}</span>
        {onRetry && <button type="button" className="btn" onClick={onRetry}>Retry</button>}
      </div>
    );
  }
  return <>{children}</>;
}
