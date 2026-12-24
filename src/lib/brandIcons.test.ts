import { describe, expect, it } from 'vitest'
import { canUseLogoInIcon, deriveHospitalInitials } from '@/lib/brandIcons'

describe('deriveHospitalInitials (App icon rules)', () => {
  it('handles French accented capitals and initials correctly', () => {
    expect(deriveHospitalInitials('Hôpital Évangélique')).toBe('HÉ')
    expect(deriveHospitalInitials('Évêché')).toBe('É')
  })

  it('skips small connector words in English and French and uses one letter for single-word names', () => {
    expect(deriveHospitalInitials('Palm Valley Hospital')).toBe('PV')
    expect(deriveHospitalInitials('Clinique de la Paix')).toBe('CP')
    expect(deriveHospitalInitials('Hospital of the Cross')).toBe('HC')
    expect(deriveHospitalInitials('Centre du Nord')).toBe('CN')
    expect(deriveHospitalInitials('Bethesda')).toBe('B')
  })

  it('rejects logos more than twice as wide as high so wide logos fall back to initials', () => {
    expect(canUseLogoInIcon(200, 100)).toBe(true)
    expect(canUseLogoInIcon(201, 100)).toBe(false)
  })
})
