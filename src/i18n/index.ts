import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import authEn from './en/auth.json'
import cashierEn from './en/cashier.json'
import commonEn from './en/common.json'
import inventoryEn from './en/inventory.json'
import patientsEn from './en/patients.json'
import pharmacyEn from './en/pharmacy.json'
import reportsEn from './en/reports.json'
import settingsEn from './en/settings.json'
import authFr from './fr/auth.json'
import cashierFr from './fr/cashier.json'
import commonFr from './fr/common.json'
import inventoryFr from './fr/inventory.json'
import patientsFr from './fr/patients.json'
import pharmacyFr from './fr/pharmacy.json'
import reportsFr from './fr/reports.json'
import settingsFr from './fr/settings.json'

export type AppLanguage = 'en' | 'fr'

const LANG_STORAGE_KEY = 'mpg-carehub:lang'

function getInitialLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'en'
  const stored = window.localStorage.getItem(LANG_STORAGE_KEY)
  if (stored === 'fr' || stored === 'en') return stored
  return 'en'
}

export function setAppLanguage(lang: AppLanguage) {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang)
    document.documentElement.lang = lang
  }
  return i18n.changeLanguage(lang)
}

void i18n.use(initReactI18next).init({
  lng: getInitialLanguage(),
  fallbackLng: 'en',
  defaultNS: 'common',
  interpolation: {
    escapeValue: false,
  },
  resources: {
    en: {
      common: commonEn,
      auth: authEn,
      cashier: cashierEn,
      patients: patientsEn,
      pharmacy: pharmacyEn,
      inventory: inventoryEn,
      reports: reportsEn,
      settings: settingsEn,
    },
    fr: {
      common: commonFr,
      auth: authFr,
      cashier: cashierFr,
      patients: patientsFr,
      pharmacy: pharmacyFr,
      inventory: inventoryFr,
      reports: reportsFr,
      settings: settingsFr,
    },
  },
})

export default i18n
