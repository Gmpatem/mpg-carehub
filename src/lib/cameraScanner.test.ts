import { describe, expect, it, vi } from 'vitest'
import {
  TwoFrameConfirmer,
  expandUpcEToUpcA,
  normalizeCameraBarcodeResult,
} from '@/lib/cameraScanner'
import { GS1_SEPARATOR } from '@/lib/gs1'
import {
  clearAllScannerListeners,
  registerScannerClaim,
  submitExternalScan,
} from '@/lib/scanner'

describe('camera barcode reader rules', () => {
  it('expands 8-digit UPC-E codes to 12-digit UPC-A', () => {
    // Classic UPC-E example: 01234565 -> 012345000065
    expect(expandUpcEToUpcA('01234565')).toBe('012345000065')
    // Ending 0,1,2: 04252614 -> 042100005264 (GS1 standard example)
    expect(expandUpcEToUpcA('04252614')).toBe('042100005264')
  })

  it('accepts ITF only when 14 digits with a valid check digit', () => {
    // Valid 14-digit GTIN
    expect(normalizeCameraBarcodeResult('itf', '03700012345676')).toEqual({
      accept: true,
      is2d: false,
      code: '03700012345676',
    })
    // Bad check digit
    expect(normalizeCameraBarcodeResult('itf', '03700012345675').accept).toBe(
      false,
    )
    // Wrong length (not 14 digits)
    expect(normalizeCameraBarcodeResult('itf', '3700012345676').accept).toBe(
      false,
    )
  })

  it('expands upc_e before passing forward', () => {
    expect(normalizeCameraBarcodeResult('upc_e', '01234565')).toEqual({
      accept: true,
      is2d: false,
      code: '012345000065',
    })
  })

  it('preserves GS1 separator char 29 on 2D codes', () => {
    const raw = `01037000123456761727120010LOT42${GS1_SEPARATOR}21SER9`
    expect(normalizeCameraBarcodeResult('data_matrix', raw)).toEqual({
      accept: true,
      is2d: true,
      code: raw,
    })
  })

  it('requires two matching frames for 1D codes and one for 2D codes', () => {
    const confirmer = new TwoFrameConfirmer()
    const eanA = normalizeCameraBarcodeResult('ean_13', '03700012345676')
    const eanB = normalizeCameraBarcodeResult('ean_13', '03700012345683')
    const dm = normalizeCameraBarcodeResult('data_matrix', '0103700012345676')

    expect(confirmer.observe(eanA)).toBeNull()
    expect(confirmer.observe(eanB)).toBeNull()
    expect(confirmer.observe(eanB)).toBe('03700012345683')
    expect(confirmer.observe(dm)).toBe('0103700012345676')
  })

  it('dispatches camera text through shared scanner claims preserving char 29', () => {
    clearAllScannerListeners()
    const onScan = vi.fn()
    const dispose = registerScannerClaim({ onScan })
    try {
      const raw = `010370001234567610LOT99${GS1_SEPARATOR}17280600`
      const evt = submitExternalScan(raw)
      expect(evt.ok).toBe(true)
      if (evt.ok) {
        expect(evt.code).toBe('03700012345676')
        expect(evt.batchNumber).toBe('LOT99')
        expect(evt.expiryDate).toBe('2028-06-30')
      }
      expect(onScan).toHaveBeenCalledTimes(1)
    } finally {
      dispose()
    }
  })
})
