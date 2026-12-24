"use client";

import { Component, type ReactNode } from "react";

type MomentImageEditorBoundaryProps = {
  children: ReactNode;
  onError: () => void;
};

type MomentImageEditorBoundaryState = {
  hasError: boolean;
};

export default class MomentImageEditorBoundary extends Component<
  MomentImageEditorBoundaryProps,
  MomentImageEditorBoundaryState
> {
  state: MomentImageEditorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): MomentImageEditorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(): void {
    this.props.onError();
  }

  render(): ReactNode {
    return this.state.hasError ? null : this.props.children;
  }
}
