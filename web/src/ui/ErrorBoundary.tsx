import { Component, type ReactNode } from 'react';

interface Props { children: ReactNode; fallback?: ReactNode; /** A new value clears the error. */ resetKey?: unknown }

export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error(error); }
  componentDidUpdate(prev: Props) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <div className="page narrow">
        <h1>Something broke on this page</h1>
        <p>Your saved work is safe on the server. Reloading usually fixes it.</p>
        <p className="row">
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>Reload</button>
          <a className="btn" href="/">Go to Home</a>
        </p>
      </div>
    );
  }
}
