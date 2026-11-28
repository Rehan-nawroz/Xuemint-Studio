import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { message: string | null };

/** A rendering failure keeps its message in the shell instead of blanking the page. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { message: null };

  static getDerivedStateFromError(error: unknown): State {
    return { message: error instanceof Error ? error.message : 'The editor failed.' };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(error, info.componentStack);
  }

  override render() {
    if (this.state.message !== null) {
      return (
        <div className="shell__error" role="alert">
          The editor hit an error: {this.state.message}
        </div>
      );
    }
    return this.props.children;
  }
}
