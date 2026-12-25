import { getHospitalDb } from '@/db/database'
import type { PatientRecord } from '@/db/types'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { getHospitalSyncEngine } from '@/sync/receiver'

async function resolvePatientMaker(
  hospitalCode: string,
  preferredStaffId?: string,
) {
  const db = getHospitalDb(hospitalCode)
  const staffRec = preferredStaffId
    ? await db.local_staff_auth.get(preferredStaffId)
    : await db.local_staff_auth.toCollection().first()
  return {
    staffId: staffRec?.staff_id ?? preferredStaffId ?? 'local-staff',
    fullName: staffRec?.full_name ?? 'Cashier',
    username: staffRec?.username ?? 'cashier',
  }
}

export async function saveNewPatientOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  maker?: {
    staffId: string
    fullName: string
    username: string
  }
  deviceId?: string
  expectNewRecord?: boolean
  payload: {
    id: string
    full_name: string
    phone: string | null
    sex: 'female' | 'male' | 'unknown'
    birth_date: string | null
    birth_date_is_estimated: boolean
    is_unknown_patient?: boolean
  }
  clearDraftScreen?: string
}): Promise<{ id: string; patientNumber: string; patient: PatientRecord }> {
  const maker =
    params.maker ??
    (await resolvePatientMaker(params.hospitalCode, params.staffId))
  const op = await enqueueAndApplyOp(params.hospitalCode, {
    type: 'patient.create',
    clinicId: params.clinicId,
    deviceId: params.deviceId,
    maker,
    expectNewRecord: params.expectNewRecord,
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
  const patientNumber = String(op.payload.patient_number ?? '')
  const patient: PatientRecord = {
    id: String(op.payload.id),
    clinic_id: params.clinicId,
    patient_number: patientNumber,
    full_name: params.payload.full_name.trim(),
    phone: params.payload.phone,
    sex: params.payload.sex,
    birth_date: params.payload.birth_date,
    birth_date_is_estimated: params.payload.birth_date_is_estimated,
    is_unknown_patient: params.payload.is_unknown_patient ?? false,
    address: null,
    next_of_kin: null,
    created_by: maker.staffId,
    created_at: op.created_at,
    seq: 0,
  }
  return {
    id: patient.id,
    patientNumber,
    patient,
  }
}

export async function updatePatientOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  clearDraftScreen?: string
  payload: {
    id: string
    full_name: string
    phone: string | null
    sex: 'female' | 'male' | 'unknown' | 'unknown'
    birth_date?: string | null
    birth_date_is_estimated?: boolean
    is_unknown_patient?: boolean
    address: string | null
    next_of_kin: string | null
  }
}): Promise<void> {
  const maker = await resolvePatientMaker(params.hospitalCode, params.staffId)
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'patient.update',
    clinicId: params.clinicId,
    maker,
    payload: params.payload,
    clearDraftScreen: params.clearDraftScreen,
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
}
