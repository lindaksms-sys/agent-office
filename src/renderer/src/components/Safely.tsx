import { Component, type ReactNode } from 'react'

/** True when this computer can draw the 3D office at all. */
export function canDraw3D(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2')
  } catch {
    return false
  }
}

interface Props {
  children: ReactNode
  /** What to show in place of the part that broke. `retry` draws that part again. */
  fallback(retry: () => void): ReactNode
}

/**
 * Keeps trouble in one part of the window from blanking the whole of it. The team runs outside the
 * window, so nothing they're doing is affected.
 */
export class Safely extends Component<Props, { broken: boolean }> {
  state = { broken: false }

  static getDerivedStateFromError(): { broken: boolean } {
    return { broken: true }
  }

  componentDidCatch(error: unknown): void {
    console.error(error)
  }

  render(): ReactNode {
    return this.state.broken ? this.props.fallback(() => this.setState({ broken: false })) : this.props.children
  }
}
