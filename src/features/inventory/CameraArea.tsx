import { useCallback, useMemo, useRef, useState } from 'react'
import type * as React from 'react'
import { useTranslation } from 'react-i18next'
import {
  CameraScanButton,
  CameraScannerPanel,
} from '@/components/shared/CameraScannerPanel'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { useCameraLabels } from '@/i18n/useCameraLabels'
import { submitExternalScan } from '@/lib/scanner'

/** What the camera has just seen: a row of the list, or a message. */
export type CameraSight =
  | { rowId: string; warning?: string }
  | { message: string; tone: 'warn' | 'bad' }

/** The camera reads one box at a time and waits for "Next box". */
export function useCamera() {
  const [open, setOpen] = useState(false)
  const [sight, setSight] = useState<CameraSight | null>(null)
  const openRef = useRef(false)
  const turn = useCallback((next: boolean) => {
    openRef.current = next
    setOpen(next)
    setSight(null)
  }, [])
  /** Does nothing while the camera is closed, as for a hand scanner. */
  const show = useCallback((next: CameraSight) => {
    if (openRef.current) setSight(next)
  }, [])
  return useMemo(
    () => ({
      open,
      sight,
      isOpen: () => openRef.current,
      toggle: () => turn(!openRef.current),
      close: () => turn(false),
      next: () => setSight(null),
      show,
    }),
    [open, sight, turn, show],
  )
}

export type Camera = ReturnType<typeof useCamera>

export function CameraButton({ camera }: { camera: Camera }) {
  const { t } = useTranslation('inventory')
  return (
    <CameraScanButton label={t('scan.button')} scan onClick={camera.toggle} />
  )
}

export function CameraArea({
  camera,
  children,
}: {
  camera: Camera
  /** The row that was just scanned, with its fields. */
  children?: (rowId: string) => React.ReactNode
}) {
  const labels = useCameraLabels()
  const { sight } = camera
  return (
    <CameraScannerPanel
      open={camera.open}
      paused={sight !== null}
      onDetected={(raw) => submitExternalScan(raw)}
      onClose={camera.close}
      onNextBox={camera.next}
      onDone={camera.close}
      labels={labels}
      result={
        sight === null ? null : 'message' in sight ? (
          <WsNoteBar
            tone={sight.tone}
            icon={sight.tone === 'bad' ? 'alert-circle' : 'alert-triangle'}
          >
            {sight.message}
          </WsNoteBar>
        ) : (
          <div className="flex flex-col gap-3">
            {sight.warning ? (
              <WsNoteBar tone="warn" icon="alert-triangle">
                {sight.warning}
              </WsNoteBar>
            ) : null}
            {children?.(sight.rowId)}
          </div>
        )
      }
    />
  )
}
