/** Typed text as hours and minutes: "915" and "9:15" both give "09:15". */
export function timeTextFrom(raw: string): string {
  const split = /^\s*(\d{1,2})\s*[:hH.]\s*(\d{0,2})/.exec(raw)
  if (split) {
    const minutes = split[2] ?? ''
    return minutes.length === 2
      ? `${split[1]!.padStart(2, '0')}:${minutes}`
      : `${split[1]}:${minutes}`
  }
  const digits = raw.replace(/\D+/g, '').slice(0, 4)
  if (digits.length < 3) return digits
  // Three digits starting with 3 to 9 can only be a one-digit hour.
  if (digits.length === 3 && Number(digits[0]) > 2) {
    return `0${digits[0]}:${digits.slice(1)}`
  }
  return `${digits.slice(0, 2)}:${digits.slice(2)}`
}

export function isFullTime(text: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text)
}
