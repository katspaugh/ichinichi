import { Component, type ReactNode } from "react";
import { Button } from "./Button";
import styles from "./ErrorBoundary.module.css";

interface Props {
  readonly title: string;
  /** Shown instead of the title when the part fails. */
  readonly fallback?: ReactNode;
  readonly children: ReactNode;
}

/** Keeps a crash inside one part of the page, and lets the user try that part again. */
export class ErrorBoundary extends Component<Props, { readonly hasFailed: boolean }> {
  state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  render() {
    if (!this.state.hasFailed) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <div className={styles.boundary} role="alert">
        <div className={styles.title}>{this.props.title}</div>
        <div className={styles.actions}>
          <Button variant="primary" onClick={() => this.setState({ hasFailed: false })}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
}
