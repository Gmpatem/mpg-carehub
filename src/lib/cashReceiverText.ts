/** Format the recorded configuration, never infer a new authorization policy. */
export function cashReceiverText(
  t: (key: string) => string,
  value: unknown,
): string {
  if (!value || typeof value !== 'object') return '—'
  const record = value as { enabled?: unknown; receiver?: unknown }
  const enabled =
    typeof record.enabled === 'boolean'
      ? t(
          record.enabled
            ? 'settings:hospital.cashHandoverOn'
            : 'settings:hospital.cashHandoverOff',
        )
      : '—'
  const receiver = ['accountant', 'treasurer', 'both'].includes(
    String(record.receiver),
  )
    ? t(`settings:director.receivers.${String(record.receiver)}`)
    : '—'
  return `${enabled} · ${receiver}`
}
