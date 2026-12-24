import { Component, type ErrorInfo, type ReactNode } from 'react'
import { ErrorState } from '@/components/shared/ErrorState'
import { Button } from '@/components/ui/button'

export interface PanelErrorBoundaryProps {
  resetKey: string
  title: string
  body: string
  retryLabel: string
  onErrorCapture?: (errorCode: string) => void
  children: ReactNode
}

interface PanelErrorBoundaryState {
  hasError: boolean
  lastResetKey: string
}

function deriveCode(error: unknown): string {
  if (error instanceof TypeError) return 'type_error'
  if (error instanceof RangeError) return 'range_error'
  if (error instanceof ReferenceError) return 'reference_error'
  if (error instanceof SyntaxError) return 'syntax_error'
  if (error instanceof Error) {
    const name = error.name.toLowerCase()
    if (name.includes('chunk')) return 'chunk_load_error'
    if (name.includes('quota')) return 'storage_quota_error'
    if (name.includes('dexie') || name.includes('database')) {
      return 'local_db_error'
    }
  }
  return 'unexpected_error'
}

export class PanelErrorBoundary extends Component<
  PanelErrorBoundaryProps,
  PanelErrorBoundaryState
> {
  state: PanelErrorBoundaryState = {
    hasError: false,
    lastResetKey: this.props.resetKey,
  }

  static getDerivedStateFromError(): Partial<PanelErrorBoundaryState> {
    return { hasError: true }
  }

  static getDerivedStateFromProps(
    props: PanelErrorBoundaryProps,
    state: PanelErrorBoundaryState,
  ): Partial<PanelErrorBoundaryState> | null {
    if (props.resetKey !== state.lastResetKey) {
      return { hasError: false, lastResetKey: props.resetKey }
    }
    return null
  }

  componentDidCatch(error: unknown, _info: ErrorInfo): void {
    this.props.onErrorCapture?.(deriveCode(error))
  }

  render() {
    if (this.state.hasError) {
      return (
        <ErrorState
          title={this.props.title}
          body={this.props.body}
          action={
            <Button
              type="button"
              variant="main"
              size="sm"
              onClick={() => this.setState({ hasError: false })}
            >
              {this.props.retryLabel}
            </Button>
          }
        />
      )
    }
    return this.props.children
  }
}
