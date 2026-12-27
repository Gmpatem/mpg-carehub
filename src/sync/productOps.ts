import { getHospitalDb } from '@/db/database'
import { enqueueAndApplyOp } from '@/sync/localApply'

/** Remembers which pack of a product a barcode belongs to. */
export async function linkBarcodeOp(params: {
  hospitalCode: string
  clinicId: string
  staffId: string
  deviceId?: string
  productId: string
  unitId: string
  barcode: string
}): Promise<void> {
  const staff = await getHospitalDb(params.hospitalCode).local_staff_auth.get(
    params.staffId,
  )
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'barcode.link',
    clinicId: params.clinicId,
    deviceId: params.deviceId,
    maker: {
      staffId: params.staffId,
      fullName: staff?.full_name ?? 'Staff',
      username: staff?.username ?? 'staff',
    },
    expectNewRecord: true,
    payload: {
      id: crypto.randomUUID(),
      product_id: params.productId,
      unit_id: params.unitId,
      code: params.barcode,
      active: true,
    },
  })
}
