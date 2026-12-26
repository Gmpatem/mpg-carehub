import { describe, expect, it } from 'vitest'
import {
  ageFromBirthDate,
  birthDateFromAge,
  buildPatientSearchTokens,
  comparePatientOrderNewestFirst,
  computeVisitTotals,
  formatPatientNumber,
  isPotentialDuplicatePatient,
  normalizePatientSearchText,
  normalizePhoneDigits,
  tokenizePatientSearchQuery,
  checkNewPatient,
} from '@/rules/patients'

describe('patient rules (Stage 3 Step 9)', () => {
  it('formats patient numbers and normalizes accent-insensitive search tokens', () => {
    expect(formatPatientNumber(142)).toBe('P-0142')
    expect(formatPatientNumber(12345)).toBe('P-12345')
    expect(normalizePatientSearchText('Aïssatou  BÉLLO')).toBe('aissatou bello')
    expect(normalizePhoneDigits('670 00 01 42')).toBe('670000142')

    const tokens = buildPatientSearchTokens({
      full_name: 'Aïssatou Ngono-Bello',
      patient_number: 'P-0002',
      phone: '670 00 01 42',
    })
    expect(tokens).toContain('aissatou')
    expect(tokens).toContain('ngono')
    expect(tokens).toContain('bello')
    expect(tokens).toContain('p-0002')
    expect(tokens).toContain('0002')
    expect(tokens).toContain('p0002')
    expect(tokens).toContain('2')
    expect(tokens).toContain('p-2')
    expect(tokens).toContain('p2')
    expect(tokens).toContain('670000142')
    expect(tokens).toContain('0142')
    expect(tokens).not.toContain('142')
    expect(tokenizePatientSearchQuery('P-2 Daniel').tokens).toEqual([
      'p-2',
      'daniel',
    ])
    expect(tokenizePatientSearchQuery('P2').tokens).toEqual(['p2'])
  })

  it('converts between age (years/months) and birth dates accurately using hospital time zone', () => {
    const ref = new Date(2026, 11, 25) // 25 Dec 2026
    expect(birthDateFromAge(34, 'years', ref)).toBe('1992-12-25')
    expect(birthDateFromAge(7, 'months', ref)).toBe('2026-05-25')

    expect(ageFromBirthDate('1992-12-25', ref)).toEqual({
      value: 34,
      unit: 'years',
    })
    expect(ageFromBirthDate('2026-05-25', ref)).toEqual({
      value: 7,
      unit: 'months',
    })
    expect(ageFromBirthDate(null, ref)).toBeNull()

    // 23:30 UTC on Dec 25 is already 00:30 on Dec 26 in Africa/Douala (UTC+1)
    const lateUtc = new Date('2026-12-25T23:30:00.000Z')
    expect(birthDateFromAge(7, 'months', lateUtc, 'UTC')).toBe('2026-05-25')
    expect(birthDateFromAge(7, 'months', lateUtc, 'Africa/Douala')).toBe(
      '2026-05-26',
    )
    expect(ageFromBirthDate('2026-05-26', lateUtc, 'Africa/Douala')).toEqual({
      value: 7,
      unit: 'months',
    })
  })

  it('calculates visit total, paid, balance and status excluding cancelled items', () => {
    const summary = computeVisitTotals(
      [
        { amount: 5000, cancelled_at: null },
        { amount: 6250, cancelled_at: null },
        { amount: 9000, cancelled_at: '2026-12-24T09:00:00Z' },
      ],
      [{ amount: 5000 }, { amount: -1000 }],
    )
    expect(summary).toEqual({
      total: 11250,
      paid: 4000,
      balance: 7250,
      status: 'part_paid',
    })

    expect(
      computeVisitTotals(
        [{ amount: 4000, cancelled_at: null }],
        [{ amount: 5000 }],
      ).status,
    ).toBe('credit')
  })

  it('orders patients newest-first deterministically and detects potential duplicates', () => {
    const sorted = [
      { id: 'b', created_at: '2026-12-25T10:00:00.000Z', seq: 2 },
      { id: 'a', created_at: '2026-12-25T10:00:00.000Z', seq: 1 },
      { id: 'c', created_at: '2026-12-25T10:05:00.000Z', seq: 3 },
    ].sort(comparePatientOrderNewestFirst)
    expect(sorted.map((x) => x.id)).toEqual(['c', 'b', 'a'])

    expect(
      isPotentialDuplicatePatient(
        {
          id: 'p1',
          full_name: 'Florence Mokube Enanga',
          phone: '670 00 01 42',
          is_unknown_patient: false,
        },
        { fullName: 'Florence Enanga', phone: '' },
      ),
    ).toBe(true)

    expect(
      isPotentialDuplicatePatient(
        {
          id: 'p1',
          full_name: 'Florence Mokube Enanga',
          phone: '670 00 01 42',
          is_unknown_patient: false,
        },
        { fullName: 'Flor', phone: '' },
      ),
    ).toBe(false)

    expect(
      isPotentialDuplicatePatient(
        {
          id: 'p1',
          full_name: 'Florence Mokube Enanga',
          phone: '670 00 01 42',
          is_unknown_patient: false,
        },
        { fullName: 'Florence Mokube Tabi', phone: '' },
      ),
    ).toBe(false)

    expect(
      isPotentialDuplicatePatient(
        {
          id: 'p1',
          full_name: 'Emmanuel Tita',
          phone: '670 00 01 42',
          is_unknown_patient: false,
        },
        { fullName: 'Someone Else', phone: '670000142' },
      ),
    ).toBe(true)
  })
})

describe('checkNewPatient', () => {
  it('asks for name, sex and age', () => {
    expect(checkNewPatient({ fullName: ' ', sex: '', age: '' })).toEqual({
      fullName: 'missing',
      sex: 'missing',
      age: 'missing',
    })
  })

  it('refuses an age that is not a whole number up to 120', () => {
    const base = { fullName: 'Ana Tabi', sex: 'female' }
    expect(checkNewPatient({ ...base, age: '3a' }).age).toBe('invalid')
    expect(checkNewPatient({ ...base, age: '121' }).age).toBe('invalid')
    expect(checkNewPatient({ ...base, age: ' 29 ' })).toEqual({})
  })
})
