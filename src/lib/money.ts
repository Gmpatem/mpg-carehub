export function getCurrencyDecimals(currency: string): number {
  try {
    const options = new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
    }).resolvedOptions()
    return options.maximumFractionDigits ?? 2
  } catch {
    return 2
  }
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

  const formatted = new Intl.NumberFormat(intlLocale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: true,
  }).format(absoluteMajor)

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
