import { cn } from 'cn'
import { deriveHospitalInitials } from '@/lib/brandIcons'

export type HospitalMarkVariant = 'menu' | 'menu-compact' | 'header' | 'login'

export interface HospitalMarkProps {
  /** Short hospital name (up to 30 characters). */
  shortName: string
  /** Optional full hospital name (used on login). */
  fullName?: string
  /** Optional PNG/JPG logo URL or data URL. */
  logoUrl?: string
  /** Where the mark is shown, controlling fixed image dimensions and text rules. */
  variant?: HospitalMarkVariant
  className?: string
}

export function HospitalMark({
  shortName,
  fullName,
  logoUrl,
  variant = 'menu',
  className,
}: HospitalMarkProps) {
  if (variant === 'header') {
    return (
      <span
        data-slot="hospital-mark"
        className={cn('text-base font-bold text-ink', className)}
      >
        {shortName}
      </span>
    )
  }

  if (variant === 'menu-compact') {
    return (
      <div
        data-slot="hospital-mark"
        className={cn('flex flex-col items-center text-center', className)}
      >
        {logoUrl ? (
          <div className="flex h-10 w-20 items-center justify-center bg-surface">
            <img
              src={logoUrl}
              alt={shortName}
              className="max-h-full max-w-full object-contain"
            />
          </div>
        ) : (
          <span className="line-clamp-3 text-sm font-bold text-main">
            {shortName}
          </span>
        )}
      </div>
    )
  }

  if (variant === 'login') {
    return (
      <div
        data-slot="hospital-mark"
        className={cn(
          'flex flex-col items-center gap-3 text-center',
          className,
        )}
      >
        {logoUrl ? (
          <div className="flex h-control-lg w-60 items-center justify-center bg-surface">
            <img
              src={logoUrl}
              alt=""
              className="max-h-full max-w-full object-contain"
            />
          </div>
        ) : null}
        <h1 className="text-2xl font-bold text-ink">{fullName ?? shortName}</h1>
      </div>
    )
  }

  return (
    <div
      data-slot="hospital-mark"
      className={cn('flex flex-col items-start gap-2', className)}
    >
      {logoUrl ? (
        <>
          <div className="flex h-control w-40 items-center justify-start bg-surface">
            <img
              src={logoUrl}
              alt=""
              className="max-h-full max-w-full object-contain object-left"
            />
          </div>
          <span className="line-clamp-2 text-base font-bold text-ink">
            {shortName}
          </span>
        </>
      ) : (
        <span className="line-clamp-2 text-lg font-bold text-main">
          {shortName}
        </span>
      )}
    </div>
  )
}

export interface AppIconPreviewProps {
  shortName: string
  fullName?: string
  iconUrl?: string
  caption: string
  className?: string
}

export function AppIconPreview({
  shortName,
  fullName,
  iconUrl,
  caption,
  className,
}: AppIconPreviewProps) {
  const initials = deriveHospitalInitials(fullName ?? shortName, shortName)
  return (
    <div
      data-slot="app-icon-preview"
      className={cn('flex items-center gap-3', className)}
    >
      {iconUrl ? (
        <img
          src={iconUrl}
          alt={shortName}
          className="size-16 shrink-0 object-contain"
        />
      ) : (
        <div
          aria-hidden="true"
          className="flex size-16 shrink-0 items-center justify-center bg-main text-2xl font-bold text-surface"
        >
          {initials}
        </div>
      )}
      <div className="flex min-w-0 flex-col">
        <span className="text-base font-bold text-ink">{shortName}</span>
        <span className="text-sm text-ink-quiet">{caption}</span>
      </div>
    </div>
  )
}
