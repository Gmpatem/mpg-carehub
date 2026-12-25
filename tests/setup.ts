import '@testing-library/jest-dom/vitest'
import 'fake-indexeddb/auto'
import { ensureI18nNamespaces } from '@/i18n'

await ensureI18nNamespaces(['patients', 'settings'])
