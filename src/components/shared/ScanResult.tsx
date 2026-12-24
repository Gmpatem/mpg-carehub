import { useEffect } from 'react'
import { cn } from 'cn'
import { CheckIcon, InfoIcon, XIcon } from 'lucide-react'

export type ScanResultKind = 'ok' | 'warn' | 'bad'

export interface ScanResultProps {
  kind: ScanResultKind
  /** Primary 24 px bold line. */
  title: string
  /** Optional 16 px second line. */
  subtitle?: string
  open: boolean
  onClose?: () => void
  /** Play browser-synthesized Web Audio tones (default false in demos, true on live scan). */
  playSound?: boolean
  className?: string
}

const kindClasses: Record<ScanResultKind, string> = {
  ok: 'bg-ok-bg text-ok-ink border-ok-ink/20',
  warn: 'bg-warn-bg text-warn-ink border-warn-ink/20',
  bad: 'bg-danger text-on-main border-danger',
}

const stayDurationMs: Record<ScanResultKind, number> = {
  ok: 3000,
  warn: 4000,
  bad: 8000,
}

function playScanTone(kind: ScanResultKind) {
  if (typeof window === 'undefined' || !window.AudioContext) return
  try {
    const ctx = new window.AudioContext()
    const playBeep = (
      freq: number,
      startOffsetSec: number,
      durationSec: number,
    ) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.frequency.value = freq
      gain.gain.value = 0.08
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(ctx.currentTime + startOffsetSec)
      osc.stop(ctx.currentTime + startOffsetSec + durationSec)
    }
    if (kind === 'ok') {
      playBeep(880, 0, 0.08)
    } else {
      playBeep(220, 0, 0.12)
      playBeep(220, 0.16, 0.12)
    }
  } catch {
    // Ignore audio blocked errors when page has not had user gesture
  }
}

export function ScanResult({
  kind,
  title,
  subtitle,
  open,
  onClose,
  playSound = false,
  className,
}: ScanResultProps) {
  useEffect(() => {
    if (!open) return
    if (playSound) playScanTone(kind)
    if (!onClose) return
    const timer = window.setTimeout(onClose, stayDurationMs[kind])
    return () => window.clearTimeout(timer)
  }, [open, kind, title, subtitle, playSound, onClose])

  if (!open) return null

  const Icon = kind === 'ok' ? CheckIcon : kind === 'warn' ? InfoIcon : XIcon

  return (
    <div
      role={kind === 'bad' ? 'alert' : 'status'}
      data-slot="scan-result"
      data-kind={kind}
      className={cn(
        'fixed bottom-6 left-6 z-40 flex min-h-control-lg max-w-dialog items-center gap-3 rounded-md border px-4 py-3 shadow-lg',
        kindClasses[kind],
        className,
      )}
    >
      <Icon className="size-6 shrink-0" />
      <div className="flex flex-col">
        <span className="text-2xl font-bold leading-tight">{title}</span>
        {subtitle ? <span className="text-base">{subtitle}</span> : null}
      </div>
    </div>
  )
}
