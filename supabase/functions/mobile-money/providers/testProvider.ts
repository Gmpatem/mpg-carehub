import type {
  MobileMoneyProvider,
  ProviderStartRequest,
  ProviderStartResult,
  ProviderStateResult,
} from './types.ts'

/**
 * Sample-hospital-only pretend provider.
 * NEVER sends any real network request or moves real money.
 * Only active when clinics.is_sample === true AND MOBILE_MONEY_TEST=on.
 */
export function createTestProvider(
  lookupState: (reference: string) => Promise<ProviderStateResult>,
): MobileMoneyProvider {
  return {
    name: 'test',
    async start(req: ProviderStartRequest): Promise<ProviderStartResult> {
      const digits = req.phone.replace(/\D+/g, '')
      const providerRef = `TEST-${req.requestId.slice(0, 8).toUpperCase()}`
      if (digits.endsWith('000')) {
        return {
          provider: 'test',
          providerRef,
          state: 'not_possible',
          reason: 'no_account',
        }
      }
      return {
        provider: 'test',
        providerRef,
        state: 'waiting',
      }
    },
    async state(reference: string): Promise<ProviderStateResult> {
      return lookupState(reference)
    },
  }
}
