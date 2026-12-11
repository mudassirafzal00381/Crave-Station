import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State { error: Error | null }

/** Catches render errors so one broken screen does not blank the whole POS. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State { return { error }; }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Screen error:', error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card stack" role="alert" style={{ maxWidth: 560, margin: '40px auto' }}>
        <h2>Something went wrong on this screen</h2>
        <p className="muted">Your data is safe. Try again; if it keeps happening, tell the manager.</p>
        <pre className="tiny muted" style={{ whiteSpace: 'pre-wrap' }}>{this.state.error.message}</pre>
        <div className="row">
          <button type="button" className="btn btn-primary btn-lg" onClick={() => this.setState({ error: null })}>Try again</button>
          <button type="button" className="btn btn-ghost btn-lg" onClick={() => window.location.assign('/')}>Home</button>
        </div>
      </div>
    );
  }
}
