import { Component } from 'react';
import { recordClientError, reportAutoError } from '../../lib/bugCapture.js';

export class AppErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || 'Unexpected page error',
    };
  }

  componentDidCatch(error, info) {
    const message = error?.message || 'React render crash';
    const stack = [error?.stack, info?.componentStack].filter(Boolean).join('\n');
    const route = typeof window !== 'undefined' ? window.location.pathname : '/';
    recordClientError({ type: 'react.boundary', message, path: route });
    reportAutoError({
      title: `[Auto] UI crash on ${route}: ${message.slice(0, 90)}`,
      errorMessage: message,
      stack,
      route,
      severity: 'P1',
    });
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="um-crash-wrap" role="alert">
        <div className="um-crash-card">
          <h2>Something went wrong on this page</h2>
          <p>
            This error was automatically reported to engineering so we can fix it quickly.
            Reloading usually clears temporary issues.
          </p>
          <div className="um-bug-actions">
            <button
              type="button"
              className="um-bug-btn primary"
              onClick={() => window.location.reload()}
            >
              Reload page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
