import Dexie, { type Table } from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'

interface SetupRecord {
  id?: number
  label: string
}

class TestSetupDatabase extends Dexie {
  records!: Table<SetupRecord, number>

  constructor() {
    super('mpg-carehub-setup-test')
    this.version(1).stores({
      records: '++id, label',
    })
  }
}

describe('Dexie IndexedDB setup', () => {
  const db = new TestSetupDatabase()

  afterEach(async () => {
    await db.records.clear()
  })

  it('saves and reads one record with Dexie', async () => {
    const id = await db.records.add({ label: 'setup-check' })
    const saved = await db.records.get(id)

    expect(saved).toEqual({ id, label: 'setup-check' })
  })
})
