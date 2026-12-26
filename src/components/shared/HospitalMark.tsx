import { cn } from '@/lib/cn'
import { deriveHospitalInitials } from '@/lib/brandIcons'

export type HospitalMarkVariant =
  'menu' | 'menu-compact' | 'side' | 'header' | 'login'

export interface HospitalMarkProps {
  /** Short hospital name (up to 30 characters). */
  shortName: string
  /** Optional full hospital name (used on login). */
  fullName?: string
  /** Optional PNG/JPG logo URL or data URL. */
  logoUrl?: string
  /** True when logo width is more than twice its height (uses wide 192×44 white field). */
  wideLogo?: boolean
  /** Where the mark is shown, controlling fixed image dimensions and text rules. */
  variant?: HospitalMarkVariant
  className?: string
}

export function HospitalMark({
  shortName,
  fullName,
  logoUrl,
  wideLogo = false,
  variant = 'menu',
  className,
}: HospitalMarkProps) {
  if (variant === 'side') {
    const initials = deriveHospitalInitials(shortName)
    if (logoUrl && wideLogo) {
      return (
        <div
          data-slot="hospital-mark"
          className={cn('flex flex-col items-start gap-1.5', className)}
        >
          <div className="flex h-11 w-48 max-w-full items-center justify-center rounded-md bg-surface px-2 py-1">
            <img
              src={logoUrl}
              alt=""
              className="max-h-full max-w-full object-contain"
            />
          </div>
          <span className="line-clamp-1 text-sm font-semibold text-surface">
            {shortName}
          </span>
        </div>
      )
    }
    return (
      <div
        data-slot="hospital-mark"
        className={cn('flex items-center gap-2.5', className)}
      >
        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-main-soft">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt=""
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="text-base font-bold text-main-dark">
              {initials}
            </span>
          )}
        </div>
        <span className="line-clamp-2 min-w-0 text-item font-bold text-surface">
          {shortName}
        </span>
      </div>
    )
  }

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
