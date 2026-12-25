export const OP_REASONS = [
  'forbidden_role',
  'module_disabled',
  'unsupported_op',
  'invalid_envelope',
  'invalid_content',
  'missing_device',
  'number_in_use',
  'barcode_in_use',
  'op_id_in_use',
  'barcode_move_requires_admin',
  'clinic_conflict',
  'patient_not_found',
  'product_or_unit_not_found',
  'unknown_device',
  'op_already_saved',
  'op_set_aside',
] as const

export type OpReasonCode = (typeof OP_REASONS)[number]
