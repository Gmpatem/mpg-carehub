import { describe, expect, it } from 'vitest'
import { parseOpPayload } from '@/sync/ops'
import { pushOpsBatchSchema } from '@/sync/ops/types'

const VALID_UUID_1 = '11111111-1111-4111-8111-111111111111'
const VALID_UUID_2 = '22222222-2222-4222-8222-222222222222'
const VALID_UUID_3 = '33333333-3333-4333-8333-333333333333'

describe('Stage 2 Part 1 Zod op schemas', () => {
  it('validates batch envelope up to 50 ops and rejects empty or >50 batches', () => {
    const sampleOp = {
      op_id: VALID_UUID_1,
      type: 'patient.create',
      device_id: VALID_UUID_2,
      created_at: '2026-12-24T12:00:00.000Z',
      payload: { id: VALID_UUID_3 },
    }
    expect(pushOpsBatchSchema.safeParse({ ops: [] }).success).toBe(false)
    expect(
      pushOpsBatchSchema.safeParse({ ops: Array(50).fill(sampleOp) }).success,
    ).toBe(true)
    expect(
      pushOpsBatchSchema.safeParse({ ops: Array(51).fill(sampleOp) }).success,
    ).toBe(false)
    expect(
      pushOpsBatchSchema.safeParse({
        ops: [{ ...sampleOp, device_id: null }],
      }).success,
    ).toBe(false)
  })

  it('validates patient.create and patient.update', () => {
    expect(
      parseOpPayload('patient.create', {
        id: VALID_UUID_1,
        patient_number: 'P-0001',
        full_name: 'Amina Bello',
        phone: '+237 670000001',
        sex: 'female',
        birth_date: '1992-05-14',
        birth_date_is_estimated: false,
        is_unknown_patient: false,
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('patient.create', {
        id: VALID_UUID_1,
        patient_number: 'P-0001',
        full_name: '',
        sex: 'female',
      }).success,
    ).toBe(false)

    expect(
      parseOpPayload('patient.update', {
        id: VALID_UUID_1,
        phone: null,
        address: 'Akwa, Douala',
      }).success,
    ).toBe(true)
  })

  it('validates service.save and product.save with integer money and units', () => {
    expect(
      parseOpPayload('service.save', {
        id: VALID_UUID_1,
        name: 'General consultation',
        category: 'consultation',
        price: 5000,
        active: true,
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('service.save', {
        id: VALID_UUID_1,
        name: 'Unpriced service',
        category: 'procedure',
        price: null,
        active: true,
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('service.save', {
        id: VALID_UUID_1,
        name: 'Negative price',
        category: 'lab',
        price: -1,
        active: true,
      }).success,
    ).toBe(false)

    expect(
      parseOpPayload('service.save', {
        id: VALID_UUID_1,
        name: 'Lab test',
        category: 'lab',
        price: 12.5,
        active: true,
      }).success,
    ).toBe(false)

    expect(
      parseOpPayload('product.save', {
        id: VALID_UUID_1,
        name: 'Paracetamol',
        strength: '500 mg',
        form: 'Tablet',
        category: 'Analgesic',
        smallest_unit_name: 'tablet',
        low_stock_level: 100,
        active: true,
        units: [
          {
            id: VALID_UUID_2,
            name: 'box',
            size: 100,
            selling_price: 2500,
            active: true,
          },
        ],
      }).success,
    ).toBe(true)
  })

  it('validates barcode.link max length 48 and clinic.save rejects SVG logos', () => {
    expect(
      parseOpPayload('barcode.link', {
        id: VALID_UUID_1,
        product_id: VALID_UUID_2,
        unit_id: VALID_UUID_3,
        code: '01234567890123',
        active: true,
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('barcode.link', {
        id: VALID_UUID_1,
        product_id: VALID_UUID_2,
        unit_id: VALID_UUID_3,
        code: 'x'.repeat(49),
        active: true,
      }).success,
    ).toBe(false)

    expect(
      parseOpPayload('clinic.save', {
        name: 'Palm Valley Hospital',
        short_name: 'Palm Valley',
        logo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        main_colour: 'blue',
        paper_width: '80',
        default_language: 'fr',
        unpaid_dispensing: 'warn',
        room_charge_rule: 'per_night',
        expiry_warning_days: 90,
      }).success,
    ).toBe(false)

    expect(
      parseOpPayload('clinic.save', {
        name: 'Palm Valley Hospital',
        short_name: 'Palm Valley',
        logo: 'data:image/png;base64,iVBORw0KGgo=',
        main_colour: 'blue',
        paper_width: '80',
        default_language: 'fr',
        unpaid_dispensing: 'warn',
        room_charge_rule: 'per_night',
        expiry_warning_days: 90,
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('clinic.save', {
        name: 'Very Long Hospital Name For Testing',
        short_name: 'A'.repeat(31),
        main_colour: 'teal',
        paper_width: '80',
        default_language: 'en',
        unpaid_dispensing: 'warn',
        room_charge_rule: 'per_night',
        expiry_warning_days: 90,
      }).success,
    ).toBe(false)
  })

  it('validates op.set_aside strict payload and reason', () => {
    expect(
      parseOpPayload('op.set_aside', {
        refused_op_id: VALID_UUID_1,
        reason: 'Entered on the wrong role, corrected manually',
        op_type: 'patient.create',
        op_content: { id: VALID_UUID_2, full_name: 'Jane Doe' },
        maker_staff_id: VALID_UUID_3,
        op_device_time: '2026-12-24T10:15:00.000Z',
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('op.set_aside', {
        refused_op_id: VALID_UUID_1,
        reason: '   ',
        op_type: 'patient.create',
        op_content: { id: VALID_UUID_2 },
        maker_staff_id: VALID_UUID_3,
        op_device_time: '2026-12-24T10:15:00.000Z',
      }).success,
    ).toBe(false)
  })
})
