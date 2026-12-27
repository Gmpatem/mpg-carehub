import {
  Camera,
  Flashlight,
  FlashlightOff,
  RefreshCw,
  ScanLine,
  X,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  TwoFrameConfirmer,
  loadCameraBarcodeDetector,
  normalizeCameraBarcodeResult,
  type CameraBarcodeDetectorLike,
} from '@/lib/cameraScanner'

export interface CameraScannerLabels {
  title: string
  changeCamera: string
  lightOn: string
  lightOff: string
  nextBox: string
  done: string
  close: string
  loadingReader: string
  hintPointAtBox: string
  errorBlocked: string
  errorNoCamera: string
  errorInsecure: string
  errorGeneric: string
}

export interface CameraScannerPanelProps {
  open: boolean
  paused: boolean
  onDetected: (rawCode: string) => void
  onClose: () => void
  onNextBox?: () => void
  onDone?: () => void
  labels: CameraScannerLabels
  result?: ReactNode
  nextBoxDisabled?: boolean
}

export function isCameraInterfaceAvailable(): boolean {
  if (typeof navigator === 'undefined') return false
  return Boolean(navigator.mediaDevices?.getUserMedia)
}

export function CameraScanButton({
  label,
  size,
  scan = false,
  onClick,
}: {
  label: string
  /** Beside a search field, where the word only says Scan. */
  scan?: boolean
  size?: 'sm' | 'default' | 'lg'
  onClick: () => void
}) {
  if (!isCameraInterfaceAvailable()) return null
  return (
    <Button type="button" variant="other" size={size} onClick={onClick}>
      {scan ? (
        <ScanLine className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Camera className="h-4 w-4" aria-hidden="true" />
      )}
      {label}
    </Button>
  )
}

function isLocalhostContext(): boolean {
  if (typeof window === 'undefined') return false
  const host = window.location.hostname
  return (
    window.isSecureContext ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]'
  )
}

type CameraErrorKind = 'blocked' | 'no_camera' | 'insecure' | 'generic' | null

function classifyCameraError(err: unknown): CameraErrorKind {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name ?? '')
      : ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'blocked'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'no_camera'
  }
  return 'generic'
}

export function CameraScannerPanel({
  open,
  paused,
  onDetected,
  onClose,
  onNextBox,
  onDone,
  labels,
  result,
  nextBoxDisabled,
}: CameraScannerPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const detectorRef = useRef<CameraBarcodeDetectorLike | null>(null)
  const confirmerRef = useRef(new TwoFrameConfirmer())
  const pausedRef = useRef(paused)
  const onDetectedRef = useRef(onDetected)
  const torchOnRef = useRef(false)

  const [loading, setLoading] = useState(false)
  const [errorKind, setErrorKind] = useState<CameraErrorKind>(null)
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([])
  const [activeDeviceId, setActiveDeviceId] = useState<string | undefined>(
    undefined,
  )
  const [torchSupported, setTorchSupported] = useState(false)
  const [torchOn, setTorchOn] = useState(false)

  useEffect(() => {
    pausedRef.current = paused
    if (!paused) {
      confirmerRef.current.reset()
    }
  }, [paused])

  useEffect(() => {
    onDetectedRef.current = onDetected
  }, [onDetected])

  const stopStream = useCallback(() => {
    const stream = streamRef.current
    if (stream) {
      for (const track of stream.getTracks()) {
        if (torchOnRef.current) {
          try {
            void track.applyConstraints({
              advanced: [{ torch: false } as MediaTrackConstraintSet],
            })
          } catch {
            // Ignore torch shutdown failure on unsupported devices
          }
        }
        track.stop()
      }
      streamRef.current = null
    }
    torchOnRef.current = false
    setTorchOn(false)
    setTorchSupported(false)
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    confirmerRef.current.reset()
  }, [])

  const startStream = useCallback(
    async (preferredDeviceId?: string) => {
      stopStream()
      if (!isLocalhostContext()) {
        setErrorKind('insecure')
        return
      }
      if (!isCameraInterfaceAvailable()) {
        setErrorKind('no_camera')
        return
      }
      setErrorKind(null)
      setLoading(true)
      try {
        const [detector, stream] = await Promise.all([
          loadCameraBarcodeDetector(),
          navigator.mediaDevices.getUserMedia({
            audio: false,
            video: preferredDeviceId
              ? { deviceId: { exact: preferredDeviceId } }
              : { facingMode: { ideal: 'environment' } },
          }),
        ])
        detectorRef.current = detector
        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play().catch(() => {})
        }
        const track = stream.getVideoTracks()[0]
        if (track) {
          const settings = track.getSettings?.()
          if (settings?.deviceId) {
            setActiveDeviceId(settings.deviceId)
          }
          const caps = track.getCapabilities?.() as
            { torch?: boolean } | undefined
          setTorchSupported(Boolean(caps?.torch))
        }
        const devices = await navigator.mediaDevices
          .enumerateDevices()
          .catch(() => [])
        setVideoDevices(devices.filter((d) => d.kind === 'videoinput'))
      } catch (err) {
        stopStream()
        setErrorKind(classifyCameraError(err))
      } finally {
        setLoading(false)
      }
    },
    [stopStream],
  )

  // Start/stop stream based on open prop and page visibility
  useEffect(() => {
    if (!open) {
      stopStream()
      setErrorKind(null)
      return
    }
    void startStream(activeDeviceId)

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stopStream()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stopStream()
    }
    // Intentionally start once per open/device switch
  }, [open, activeDeviceId, startStream, stopStream])

  // Frame detection loop
  useEffect(() => {
    if (!open || errorKind) return
    let stopped = false
    let timerId: number | null = null
    let busy = false

    const tick = async () => {
      if (stopped) return
      const video = videoRef.current
      const detector = detectorRef.current
      if (
        !busy &&
        !pausedRef.current &&
        document.visibilityState === 'visible' &&
        video &&
        detector &&
        video.readyState >= 2 &&
        video.videoWidth > 0
      ) {
        busy = true
        try {
          const hits = await detector.detect(video)
          if (!stopped && !pausedRef.current && hits.length > 0) {
            for (const hit of hits) {
              const norm = normalizeCameraBarcodeResult(
                hit.format,
                hit.rawValue,
              )
              const confirmed = confirmerRef.current.observe(norm)
              if (confirmed) {
                try {
                  navigator.vibrate?.(60)
                } catch {
                  // Ignore vibration failure
                }
                window.dispatchEvent(new Event('mpg-activity'))
                onDetectedRef.current(confirmed)
                break
              }
            }
          }
        } catch {
          // Ignore single-frame decode errors
        } finally {
          busy = false
        }
      }
      if (!stopped) {
        timerId = window.setTimeout(() => {
          void tick()
        }, 120)
      }
    }

    timerId = window.setTimeout(() => {
      void tick()
    }, 150)

    return () => {
      stopped = true
      if (timerId !== null) window.clearTimeout(timerId)
    }
  }, [open, errorKind])

  if (!open) return null

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track || !torchSupported) return
    const next = !torchOnRef.current
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      })
      torchOnRef.current = next
      setTorchOn(next)
    } catch {
      // Torch toggle not accepted
    }
  }

  const handleChangeCamera = () => {
    if (videoDevices.length < 2) return
    const idx = videoDevices.findIndex((d) => d.deviceId === activeDeviceId)
    const next = videoDevices[(idx + 1) % videoDevices.length]
    if (next?.deviceId) {
      setActiveDeviceId(next.deviceId)
    }
  }

  const errorMessage =
    errorKind === 'blocked'
      ? labels.errorBlocked
      : errorKind === 'no_camera'
        ? labels.errorNoCamera
        : errorKind === 'insecure'
          ? labels.errorInsecure
          : errorKind === 'generic'
            ? labels.errorGeneric
            : null

  return (
    <section
      aria-label={labels.title}
      className="flex flex-col gap-3 rounded-card border border-line bg-surface p-3"
      data-testid="camera-scanner-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <Camera className="h-4 w-4 text-ink-quiet" aria-hidden="true" />
          <span>{labels.title}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {torchSupported ? (
            <Button
              type="button"
              variant="other"
              size="sm"
              onClick={() => void toggleTorch()}
            >
              {torchOn ? (
                <FlashlightOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Flashlight className="h-4 w-4" aria-hidden="true" />
              )}
              {torchOn ? labels.lightOff : labels.lightOn}
            </Button>
          ) : null}
          {videoDevices.length > 1 ? (
            <Button
              type="button"
              variant="other"
              size="sm"
              onClick={handleChangeCamera}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {labels.changeCamera}
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            <X className="h-4 w-4" aria-hidden="true" />
            {labels.close}
          </Button>
        </div>
      </div>

      {errorMessage ? (
        <div
          className="rounded-md border border-bad-line bg-bad-bg px-3 py-2 text-sm text-bad-ink"
          role="alert"
        >
          {errorMessage}
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-md bg-ink">
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            className="max-h-64 w-full object-cover"
          />
          {loading ? (
            <div className="absolute inset-0 flex items-center justify-center bg-ink/60 text-sm text-surface">
              {labels.loadingReader}
            </div>
          ) : null}
        </div>
      )}

      {!errorMessage && !result ? (
        <p className="text-xs text-ink-quiet">{labels.hintPointAtBox}</p>
      ) : null}

      {result ? (
        <div className="flex flex-col gap-3 rounded-md border border-line bg-page p-3">
          {result}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {onDone ? (
              <Button type="button" variant="other" onClick={onDone}>
                {labels.done}
              </Button>
            ) : null}
            {onNextBox ? (
              <Button
                type="button"
                variant="main"
                disabled={nextBoxDisabled}
                onClick={onNextBox}
              >
                {labels.nextBox}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}
