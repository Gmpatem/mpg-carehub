import { useEffect, useState, type ReactNode } from 'react'
import { Choice } from '@/components/shared/Choice'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export interface UnknownBarcodeProductChoice {
  id: string
  name: string
  meta?: string
  units: readonly { id: string; label: string }[]
}

export function UnknownBarcodeDialog({
  open,
  barcode,
  title,
  barcodeLabel,
  productLabel,
  productPlaceholder,
  packLabel,
  cancelLabel,
  confirmLabel,
  emptyText,
  searchQuery,
  onSearchChange,
  products,
  submitting = false,
  extraAction,
  onOpenChange,
  onConfirm,
}: {
  open: boolean
  barcode: string
  title: string
  barcodeLabel: string
  productLabel: string
  productPlaceholder: string
  packLabel: string
  cancelLabel: string
  confirmLabel: string
  emptyText: string
  searchQuery: string
  onSearchChange: (q: string) => void
  products: readonly UnknownBarcodeProductChoice[]
  submitting?: boolean
  extraAction?: ReactNode
  onOpenChange: (open: boolean) => void
  onConfirm: (productId: string, unitId: string) => void
}) {
  const [selectedProduct, setSelectedProduct] =
    useState<UnknownBarcodeProductChoice | null>(null)
  const [selectedUnitId, setSelectedUnitId] = useState('')

  useEffect(() => {
    if (!open) {
      setSelectedProduct(null)
      setSelectedUnitId('')
    }
  }, [open, barcode])

  const searchResults: SearchBoxResult[] = products.map((p) => ({
    id: p.id,
    name: p.name,
    meta: p.meta,
  }))

  const canConfirm = Boolean(selectedProduct && selectedUnitId && !submitting)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (canConfirm && selectedProduct) {
              onConfirm(selectedProduct.id, selectedUnitId)
            }
          }}
        >
          <div className="flex items-center justify-between gap-4">
            <HelpText>{barcodeLabel}</HelpText>
            <BodyText className="font-semibold tabular-nums">
              {barcode}
            </BodyText>
          </div>

          <SearchBox
            label={productLabel}
            placeholder={productPlaceholder}
            value={searchQuery}
            onChange={onSearchChange}
            results={searchResults}
            onSelect={(res) => {
              const found = products.find((p) => p.id === res.id) ?? null
              setSelectedProduct(found)
              setSelectedUnitId(found?.units[0]?.id ?? '')
            }}
            emptyText={emptyText}
            clearOnSelect={false}
            autoFocus
          />

          {selectedProduct ? (
            <div className="flex flex-col gap-2">
              <HelpText>{packLabel}</HelpText>
              <Choice
                ariaLabel={packLabel}
                value={selectedUnitId}
                onChange={setSelectedUnitId}
                options={selectedProduct.units.map((u) => ({
                  value: u.id,
                  label: u.label,
                }))}
              />
            </div>
          ) : null}

          <DialogFooter>
            {extraAction}
            <Button
              type="button"
              variant="other"
              onClick={() => onOpenChange(false)}
            >
              {cancelLabel}
            </Button>
            <Button
              type="submit"
              variant="main"
              disabled={!canConfirm}
              shortcut="Enter"
            >
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
