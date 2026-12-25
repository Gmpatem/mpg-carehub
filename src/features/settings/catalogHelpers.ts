import { getHospitalDb } from '@/db/database'
import type {
  ComputerConfig,
  ProductBarcodeRecord,
  ProductRecord,
  ProductUnitRecord,
} from '@/db/types'
import { enqueueAndApplyOp } from '@/sync/localApply'
import type { ProductSavePayload } from '@/sync/ops/product.save'
import { getHospitalSyncEngine } from '@/sync/receiver'

export async function resolveOpActorAndDevice(
  hospitalCode: string,
  preferredStaffId?: string,
) {
  const db = getHospitalDb(hospitalCode)
  const [staffRec, computerEntry] = await Promise.all([
    preferredStaffId
      ? db.local_staff_auth.get(preferredStaffId)
      : db.local_staff_auth.toCollection().first(),
    db.device_settings.get('computer'),
  ])
  return {
    maker: {
      staffId: staffRec?.staff_id ?? preferredStaffId ?? 'local-admin',
      fullName: staffRec?.full_name ?? 'Admin',
      username: staffRec?.username ?? 'admin',
    },
    deviceId:
      (computerEntry?.value as ComputerConfig | undefined)?.device_id ??
      'offline-device',
  }
}

export async function saveProductOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  payload: ProductSavePayload
  clearDraftScreen?: string
  clearDraftRow?: { screen: string; rowId: string }
}): Promise<void> {
  const { maker, deviceId } = await resolveOpActorAndDevice(
    params.hospitalCode,
    params.staffId,
  )
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'product.save',
    clinicId: params.clinicId,
    deviceId,
    maker,
    clearDraftScreen: params.clearDraftScreen,
    clearDraftRow: params.clearDraftRow,
    payload: params.payload as unknown as Record<string, unknown>,
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
}

export async function saveServiceOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  clearDraftRow?: { screen: string; rowId: string }
  payload: {
    id: string
    name: string
    category: 'consultation' | 'lab' | 'procedure' | 'room' | 'other'
    price: number | null
    active: boolean
  }
}): Promise<void> {
  const { maker, deviceId } = await resolveOpActorAndDevice(
    params.hospitalCode,
    params.staffId,
  )
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'service.save',
    clinicId: params.clinicId,
    deviceId,
    maker,
    clearDraftRow: params.clearDraftRow,
    payload: params.payload,
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
}

export async function saveBarcodeLinkOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  payload: {
    id: string
    product_id: string
    unit_id: string
    code: string
    active: boolean
  }
}): Promise<void> {
  const { maker, deviceId } = await resolveOpActorAndDevice(
    params.hospitalCode,
    params.staffId,
  )
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'barcode.link',
    clinicId: params.clinicId,
    deviceId,
    maker,
    payload: params.payload,
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
}

export function findPrimaryUnits(units: readonly ProductUnitRecord[]): {
  smallestUnit: ProductUnitRecord | null
  packUnit: ProductUnitRecord | null
} {
  const sorted = [...units].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1
    return a.size - b.size
  })
  const smallestUnit = sorted.find((u) => u.size === 1) ?? null
  const packUnit =
    sorted.find((u) => u.size > 1 && u.id !== smallestUnit?.id) ?? null
  return { smallestUnit, packUnit }
}

export function groupProductBarcodes(
  barcodes: readonly ProductBarcodeRecord[],
): Map<string, ProductBarcodeRecord[]> {
  const map = new Map<string, ProductBarcodeRecord[]>()
  for (const bc of barcodes) {
    if (!bc.active) continue
    const list = map.get(bc.unit_id) ?? []
    list.push(bc)
    map.set(bc.unit_id, list)
  }
  return map
}

export function findBarcodeOwnerProduct(
  code: string,
  allBarcodes: readonly ProductBarcodeRecord[],
  allProducts: readonly ProductRecord[],
): { barcode: ProductBarcodeRecord; product: ProductRecord } | null {
  const normalized = code.trim().toLowerCase()
  if (!normalized) return null
  const activeMatch = allBarcodes.find(
    (b) => b.active && b.code.trim().toLowerCase() === normalized,
  )
  if (!activeMatch) return null
  const prod = allProducts.find((p) => p.id === activeMatch.product_id)
  if (!prod) return null
  return { barcode: activeMatch, product: prod }
}
