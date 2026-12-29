import { useLiveQuery } from 'dexie-react-hooks'
import { getHospitalDb } from '@/db/database'
import type { ComputerConfig } from '@/db/types'

export function useReceiptOutput(code: string): 'download' | 'printer' {
  return (
    useLiveQuery(async () => {
      const entry = await getHospitalDb(code).device_settings.get('computer')
      return (entry?.value as ComputerConfig | undefined)?.receipt_output ===
        'printer'
        ? 'printer'
        : 'download'
    }, [code]) ?? 'download'
  )
}
