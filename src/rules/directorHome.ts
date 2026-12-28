/** Derived dashboard values use the same integer report totals as the day report. */
export function directorOverview(
  today: number,
  yesterday: number,
  unpricedItems: number,
  unpricedProducts: number,
) {
  const difference = today - yesterday
  return {
    difference,
    comparisonAmount: Math.abs(difference),
    missingPrices: unpricedItems + unpricedProducts,
  }
}
