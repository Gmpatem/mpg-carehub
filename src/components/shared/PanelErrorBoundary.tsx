import { Component, type ErrorInfo, type ReactNode } from 'react'
import { ErrorState } from '@/components/shared/ErrorState'
import { Button } from '@/components/ui/button'
import {
  resetAllBlockedLazyLoads,
  subscribeLazyOnlineRecovery,
} from '@/lib/lazyWithRetry'

export interface PanelErrorBoundaryProps {
  resetKey: string
  title: string
  body: string
  retryLabel: string
  closeLabel?: string
  asDialog?: boolean
  dialogOpen?: boolean
  onDialogOpenChange?: (open: boolean) => void
  centered?: boolean
  onErrorCapture?: (errorCode: string) => void
  onRetry?: () => void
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
  private unsubOnlineRecovery: (() => void) | null = null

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

  componentDidUpdate(
    _prevProps: PanelErrorBoundaryProps,
    prevState: PanelErrorBoundaryState,
  ): void {
    if (this.state.hasError && !this.unsubOnlineRecovery) {
      this.unsubOnlineRecovery = subscribeLazyOnlineRecovery(() => {
        if (this.state.hasError) {
          this.handleRetry()
        }
      })
    } else if (
      !this.state.hasError &&
      prevState.hasError &&
      this.unsubOnlineRecovery
    ) {
      this.unsubOnlineRecovery()
      this.unsubOnlineRecovery = null
    }
  }

  componentWillUnmount(): void {
    this.unsubOnlineRecovery?.()
    this.unsubOnlineRecovery = null
  }

  componentDidCatch(error: unknown, _info: ErrorInfo): void {
    this.props.onErrorCapture?.(deriveCode(error))
    if (!this.unsubOnlineRecovery) {
      this.unsubOnlineRecovery = subscribeLazyOnlineRecovery(() => {
        if (this.state.hasError) {
          this.handleRetry()
        }
      })
    }
  }

  private handleRetry = () => {
    resetAllBlockedLazyLoads()
    this.props.onRetry?.()
    this.setState({ hasError: false })
  }

  render() {
    if (this.state.hasError) {
      if (this.props.asDialog) {
        const open = Boolean(this.props.dialogOpen)
        if (!open) return null
        return (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-veil p-6"
          >
            <div className="flex w-full max-w-dialog flex-col gap-4 rounded-md border border-line bg-surface p-6">
              <ErrorState
                title={this.props.title}
                body={this.props.body}
                action={
                  <Button
                    type="button"
                    variant="main"
                    size="sm"
                    onClick={this.handleRetry}
                  >
                    {this.props.retryLabel}
                  </Button>
                }
              />
              {this.props.closeLabel ? (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="other"
                    onClick={() => {
                      this.setState({ hasError: false })
                      this.props.onDialogOpenChange?.(false)
                    }}
                  >
                    {this.props.closeLabel}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        )
      }

      const content = (
        <ErrorState
          title={this.props.title}
          body={this.props.body}
          action={
            <Button
              type="button"
              variant="main"
              size="sm"
              onClick={this.handleRetry}
            >
              {this.props.retryLabel}
            </Button>
          }
        />
      )

      if (this.props.centered) {
        return (
          <main className="flex min-h-screen flex-col items-center justify-center bg-page p-6">
            <div className="w-full max-w-dialog">{content}</div>
          </main>
        )
      }

      return content
    }
    return this.props.children
  }
}
