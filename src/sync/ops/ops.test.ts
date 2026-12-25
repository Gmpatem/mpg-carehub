import { describe, expect, it } from 'vitest'
import { describeOpReason, hasTechnicalJargon } from '@/sync/opReasonMessages'
import { OP_REASONS, parseOpPayload } from '@/sync/ops'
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

  it('validates Stage 4 cashier op payloads strictly', () => {
    expect(
      parseOpPayload('visit.open', {
        id: VALID_UUID_1,
        patient_id: VALID_UUID_2,
        visit_number: 'V-00001',
        opened_at: '2026-12-25T10:00:00.000Z',
        is_walk_in: false,
        buyer_name: null,
        is_emergency: false,
        items: [
          {
            id: VALID_UUID_3,
            kind: 'service',
            service_id: VALID_UUID_1,
            product_id: null,
            name: 'Consultation',
            unit_name: 'visit',
            unit_size: 1,
            quantity: 2,
            unit_price: 2500,
            amount: 5000,
            given_at: null,
          },
        ],
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('visit.open', {
        id: VALID_UUID_1,
        patient_id: null,
        visit_number: 'V-00002',
        opened_at: '2026-12-25T10:00:00.000Z',
        is_walk_in: true,
        buyer_name: 'Alice',
        is_emergency: false,
        items: [],
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('bill.add_items', {
        visit_id: VALID_UUID_1,
        items: [
          {
            id: VALID_UUID_2,
            kind: 'service',
            service_id: VALID_UUID_3,
            product_id: null,
            name: 'Bad amount',
            unit_name: 'visit',
            unit_size: 1,
            quantity: 2,
            unit_price: 1500,
            amount: 2000,
            given_at: null,
          },
        ],
      }).success,
    ).toBe(false)

    expect(
      parseOpPayload('visit.move', {
        visit_id: VALID_UUID_1,
        target_patient_id: VALID_UUID_2,
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('bill.cancel_item', {
        bill_item_id: VALID_UUID_1,
        reason: 'Entered by mistake',
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('bill.set_price', {
        bill_item_id: VALID_UUID_1,
        unit_price: 4500,
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('payment.record', {
        id: VALID_UUID_1,
        visit_id: VALID_UUID_2,
        receipt_number: 'C1-00001',
        kind: 'payment',
        method: 'cash',
        amount: 5000,
        reference: null,
        taken_at: '2026-12-25T10:05:00.000Z',
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('payment.refund', {
        id: VALID_UUID_1,
        visit_id: VALID_UUID_2,
        corrects_payment_id: VALID_UUID_3,
        receipt_number: 'C1-00002',
        amount: 2000,
        reason: 'Overcharged',
        taken_at: '2026-12-25T10:10:00.000Z',
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('payment.correct', {
        visit_id: VALID_UUID_1,
        corrects_payment_id: VALID_UUID_2,
        correction_payment_id: VALID_UUID_3,
        correction_receipt_number: 'C1-00003',
        new_payment_id: null,
        new_receipt_number: null,
        new_method: '',
        new_amount: 0,
        new_reference: null,
        reason: 'Never taken',
      }).success,
    ).toBe(true)

    expect(
      parseOpPayload('cash.close', {
        id: VALID_UUID_1,
        closed_at: '2026-12-25T18:00:00.000Z',
        counted_cash: 15000,
        note: 'All good',
        payment_ids: [VALID_UUID_2],
      }).success,
    ).toBe(true)

    for (const code of OP_REASONS) {
      const en = describeOpReason(code, 'en')
      const fr = describeOpReason(code, 'fr')
      expect(en.length).toBeGreaterThan(5)
      expect(fr.length).toBeGreaterThan(5)
      expect(hasTechnicalJargon(en)).toBe(false)
      expect(hasTechnicalJargon(fr)).toBe(false)
    }
  })
})
