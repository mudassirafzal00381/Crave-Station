import type { ReactNode } from 'react';
import { Spinner } from './Spinner';

/** Loading / error / content for a React Query result. */
export function QueryState({ isLoading, error, onRetry, children }: { isLoading: boolean; error: unknown; onRetry?: () => void; children: ReactNode }) {
  if (isLoading) return <Spinner />;
  if (error) {
    return (
      <div className="error-box row between" role="alert">
        <span>Could not load: {error instanceof Error ? error.message : String(error)}</span>
        {onRetry && <button type="button" className="btn" onClick={onRetry}>Retry</button>}
      </div>
    );
  }
  return <>{children}</>;
}
