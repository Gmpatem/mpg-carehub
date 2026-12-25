import type { BrandColour } from '@/config/brand'
import { canUseLogoInIcon, deriveHospitalInitials } from '@/lib/brandIcons'
import { HospitalMark } from '@/components/shared/HospitalMark'

export interface HospitalPreviewCardProps {
  name: string
  shortName: string
  colour: BrandColour
  logoUrl?: string | null
  address?: string | null
  phone?: string | null
  receiptFooter?: string | null
  sampleLineLabel: string
  sampleAmountText: string
  totalLabel: string
  totalAmountText: string
  iconPreviewLabel: string
  iconSizeText: string
  logoNaturalDimensions?: { width: number; height: number } | null
}

export function HospitalPreviewCard({
  name,
  shortName,
  colour,
  logoUrl,
  address,
  phone,
  receiptFooter,
  sampleLineLabel,
  sampleAmountText,
  totalLabel,
  totalAmountText,
  iconPreviewLabel,
  iconSizeText,
  logoNaturalDimensions,
}: HospitalPreviewCardProps) {
  const displayShort = shortName.trim() || name.trim() || 'MPG Care Hub'
  const displayFull = name.trim() || displayShort
  const showLogoInSquare =
    Boolean(logoUrl) &&
    (!logoNaturalDimensions ||
      canUseLogoInIcon(
        logoNaturalDimensions.width,
        logoNaturalDimensions.height,
      ))
  const initials = deriveHospitalInitials(displayFull, displayShort)

  return (
    <div className="flex flex-col gap-3">
      {/* Live hospital colour menu + 48 px app icon preview */}
      <div
        data-brand={colour}
        className="flex items-center justify-between gap-3 rounded-md border border-line bg-page p-3"
      >
        <div className="min-w-0 flex-1 rounded-md border border-line bg-surface p-3">
          <HospitalMark
            shortName={displayShort}
            logoUrl={logoUrl ?? undefined}
            variant="menu"
          />
        </div>

        <div className="flex shrink-0 flex-col items-center gap-1">
          {showLogoInSquare && logoUrl ? (
            <div className="flex size-12 items-center justify-center rounded-md border border-line bg-surface p-1">
              <img
                src={logoUrl}
                alt={iconPreviewLabel}
                className="max-h-full max-w-full object-contain"
              />
            </div>
          ) : (
            <div
              aria-label={iconPreviewLabel}
              className="flex size-12 items-center justify-center rounded-md bg-main text-lg font-bold text-on-main"
            >
              {initials}
            </div>
          )}
          <span className="text-sm text-ink-quiet">{iconSizeText}</span>
        </div>
      </div>

      {/* Black-on-white thermal receipt preview */}
      <div className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3 text-sm text-ink">
        <div className="flex flex-col items-center text-center">
          <span className="text-base font-bold">{displayFull}</span>
          {address?.trim() ? <span>{address.trim()}</span> : null}
          {phone?.trim() ? <span>{phone.trim()}</span> : null}
        </div>

        <div className="border-t border-dashed border-line pt-2 flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2">
            <span>{sampleLineLabel}</span>
            <span className="tabular-nums">{sampleAmountText}</span>
          </div>
          <div className="flex items-baseline justify-between gap-2 text-base font-bold">
            <span>{totalLabel}</span>
            <span className="tabular-nums">{totalAmountText}</span>
          </div>
        </div>

        {receiptFooter?.trim() ? (
          <p className="border-t border-dashed border-line pt-2 text-center">
            {receiptFooter.trim()}
          </p>
        ) : null}
      </div>
    </div>
  )
}
