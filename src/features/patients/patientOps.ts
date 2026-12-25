import { getHospitalDb } from '@/db/database'
import type { ComputerConfig } from '@/db/types'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { getHospitalSyncEngine } from '@/sync/receiver'

async function resolvePatientActor(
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
      staffId: staffRec?.staff_id ?? preferredStaffId ?? 'local-staff',
      fullName: staffRec?.full_name ?? 'Cashier',
      username: staffRec?.username ?? 'cashier',
    },
    deviceId:
      (computerEntry?.value as ComputerConfig | undefined)?.device_id ??
      'offline-device',
  }
}

export async function saveNewPatientOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  payload: {
    id: string
    full_name: string
    phone: string | null
    sex: 'female' | 'male'
    birth_date: string | null
    birth_date_is_estimated: boolean
    is_unknown_patient?: boolean
  }
  clearDraftScreen?: string
}): Promise<{ id: string; patientNumber: string }> {
  const { maker, deviceId } = await resolvePatientActor(
    params.hospitalCode,
    params.staffId,
  )
  const op = await enqueueAndApplyOp(params.hospitalCode, {
    type: 'patient.create',
    clinicId: params.clinicId,
    deviceId,
    maker,
    payload: {
      id: params.payload.id,
      full_name: params.payload.full_name,
      phone: params.payload.phone,
      sex: params.payload.sex,
      birth_date: params.payload.birth_date,
      birth_date_is_estimated: params.payload.birth_date_is_estimated,
      is_unknown_patient: params.payload.is_unknown_patient ?? false,
    },
    clearDraftScreen: params.clearDraftScreen,
  })
  const engine = getHospitalSyncEngine(params.hospitalCode)
  engine.requestSaveSync()
  return {
    id: String(op.payload.id),
    patientNumber: String(op.payload.patient_number ?? ''),
  }
}

export async function updatePatientOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  payload: {
    id: string
    full_name: string
    phone: string | null
    sex: 'female' | 'male' | 'unknown'
    birth_date?: string | null
    birth_date_is_estimated?: boolean
    is_unknown_patient?: boolean
    address: string | null
    next_of_kin: string | null
  }
}): Promise<void> {
  const { maker, deviceId } = await resolvePatientActor(
    params.hospitalCode,
    params.staffId,
  )
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'patient.update',
    clinicId: params.clinicId,
    deviceId,
    maker,
    payload: params.payload,
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
}
