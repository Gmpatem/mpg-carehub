import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { CameraScannerLabels } from '@/components/shared/CameraScannerPanel'

export function useCameraLabels(): CameraScannerLabels {
  const { t } = useTranslation('inventory')
  return useMemo(
    () => ({
      title: t('camera.title'),
      changeCamera: t('camera.changeCamera'),
      lightOn: t('camera.lightOn'),
      lightOff: t('camera.lightOff'),
      nextBox: t('camera.nextBox'),
      done: t('camera.done'),
      close: t('camera.close'),
      loadingReader: t('camera.loadingReader'),
      hintPointAtBox: t('camera.hintPointAtBox'),
      errorBlocked: t('camera.errorBlocked'),
      errorNoCamera: t('camera.errorNoCamera'),
      errorInsecure: t('camera.errorInsecure'),
      errorGeneric: t('camera.errorGeneric'),
    }),
    [t],
  )
}
