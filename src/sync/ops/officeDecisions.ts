import { z } from 'zod'

export const priceListItemSchema = z.object({
  target_type: z.enum(['service', 'product_unit', 'cash_receiver']),
  target_id: z.string().uuid().nullable(),
  name: z.string().min(1).max(200).optional(),
  old_price: z.number().int().min(0).max(99999999).nullable().optional(),
  new_price: z.number().int().min(0).max(99999999).nullable().optional(),
  old_value: z.unknown().optional(),
  new_value: z.unknown().optional(),
})

export const priceListEnterPayloadSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['prices', 'cash_receiver']).default('prices'),
  items: z.array(priceListItemSchema).min(1).max(200),
  note: z.string().max(300).nullable().optional(),
})

export const priceListConfirmPayloadSchema = z.object({
  id: z.string().uuid(),
})

export const priceListRefusePayloadSchema = z.object({
  id: z.string().uuid(),
  reason: z.string().trim().min(1).max(240),
})

export const priceListTakeBackPayloadSchema = z.object({
  id: z.string().uuid(),
})

export const priceListLetCountPayloadSchema = z.object({
  id: z.string().uuid(),
})

export const staffRequestAskPayloadSchema = z.object({
  id: z.string().uuid(),
  action: z.enum(['add', 'set_roles', 'deactivate', 'activate']).default('add'),
  target_staff_id: z.string().uuid().nullable().optional(),
  full_name: z.string().trim().min(1).max(120),
  username: z.string().trim().min(1).max(40),
  roles: z
    .array(z.enum(['cashier', 'pharmacist', 'storekeeper', 'viewer']))
    .min(1),
})

export const staffRequestApprovePayloadSchema = z.object({
  id: z.string().uuid(),
})

export const staffRequestRefusePayloadSchema = z.object({
  id: z.string().uuid(),
  reason: z.string().trim().max(240).nullable().optional(),
})

export const staffRequestKeepPayloadSchema = z.object({
  id: z.string().uuid(),
})

export const staffRequestUndoPayloadSchema = z.object({
  id: z.string().uuid(),
  reason: z.string().trim().max(240).nullable().optional(),
})
