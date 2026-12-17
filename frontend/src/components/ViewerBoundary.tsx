import { Component, type ReactNode } from 'react';

interface ViewerBoundaryProps {
  children: ReactNode;
  original: string;
  onClose: () => void;
}

interface ViewerBoundaryState {
  failed: boolean;
}

// Stands outside the lazy viewer: a module that fails to download shows this instead of taking the page down
export default class ViewerBoundary extends Component<
  ViewerBoundaryProps,
  ViewerBoundaryState
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        className="viewer"
        role="alertdialog"
        aria-modal="true"
        aria-label="Viewer"
      >
        <div className="viewer-bar">
          <h2>The viewer could not be loaded.</h2>
          <div className="viewer-controls">
            <a href={this.props.original} target="_blank" rel="noreferrer">
              Open original
            </a>
            <button type="button" onClick={this.props.onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }
}
