export type ProviderAnswerState =
  | 'waiting'
  | 'paid'
  | 'refused'
  | 'no_answer'
  | 'not_possible'
  | 'unknown'

export interface ProviderStartRequest {
  requestId: string
  method: string
  amount: number
  phone: string
  reference: string
}

export interface ProviderStartResult {
  provider: string
  providerRef: string
  state: ProviderAnswerState
  reason?: string
}

export interface ProviderStateResult {
  state: ProviderAnswerState
  amount?: number
  reason?: string
  providerRef?: string
}

export interface MobileMoneyProvider {
  readonly name: string
  start(req: ProviderStartRequest): Promise<ProviderStartResult>
  state(reference: string): Promise<ProviderStateResult>
}
