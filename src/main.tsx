import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import './i18n'
import App from '@/app/App'
import { installAmountFieldSelect } from '@/lib/amountFieldSelect'
import { initPwaRegistration } from '@/sync/pwa'

initPwaRegistration()
installAmountFieldSelect()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

;(window as unknown as { __mpgAppStarted?: boolean }).__mpgAppStarted = true
