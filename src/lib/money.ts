const currencyDecimalsCache = new Map<string, number>()
const moneyFormatterCache = new Map<string, Intl.NumberFormat>()

export function getCurrencyDecimals(currency: string): number {
  const cached = currencyDecimalsCache.get(currency)
  if (cached !== undefined) return cached
  let decimals = 2
  try {
    const options = new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
    }).resolvedOptions()
    decimals = options.maximumFractionDigits ?? 2
  } catch {
    decimals = 2
  }
  currencyDecimalsCache.set(currency, decimals)
  return decimals
}

export function formatMoneyAmount(
  amount: number,
  currency: string,
  locale = 'en',
): string {
  const decimals = getCurrencyDecimals(currency)
  const divisor = 10 ** decimals
  const isNegative = amount < 0
  const absoluteMajor = Math.abs(amount) / divisor
  const intlLocale = locale.startsWith('fr') ? 'fr-FR' : 'en-US'
  const cacheKey = `${intlLocale}:${decimals}`
  let fmt = moneyFormatterCache.get(cacheKey)
  if (!fmt) {
    fmt = new Intl.NumberFormat(intlLocale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: true,
    })
    moneyFormatterCache.set(cacheKey, fmt)
  }

  const formatted = fmt.format(absoluteMajor)

  return isNegative ? `\u2212${formatted}` : formatted
}

export function formatMoney(
  amount: number,
  currency: string,
  locale = 'en',
  showCurrency = false,
): string {
  const formatted = formatMoneyAmount(amount, currency, locale)
  return showCurrency ? `${formatted} ${currency}` : formatted
}
