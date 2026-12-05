import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CircleAlert,
  CircleCheck,
  Download,
  Info,
  RefreshCw,
  RotateCcw,
  type LucideIcon
} from 'lucide-react'
import Modal from './ui/Modal'

// The desktop demo's updates, as its main process reports them (apps/desktop-demo/src/main/updater.ts)
type UpdateState =
  | { status: 'idle' | 'checking' | 'none' | 'unsupported' }
  | { status: 'available'; version: string }
  | { status: 'downloading'; version?: string; percent: number }
  | { status: 'downloaded'; version: string }
  | { status: 'error'; message: string }

interface DesktopUpdater {
  state: () => Promise<UpdateState>
  check: () => Promise<void>
  install: () => Promise<void>
  onStatus: (listener: (state: UpdateState) => void) => () => void
}

// Only the desktop demo's preload defines it; in a browser the control renders nothing
function desktopUpdater(): DesktopUpdater | undefined {
  return (window as { masaratDesktop?: { updater?: DesktopUpdater } }).masaratDesktop?.updater
}

type Status = UpdateState['status']

// Results that show briefly on the button, then fall back to "Check for updates"
const TRANSIENT: readonly Status[] = ['none', 'unsupported', 'error']
const TRANSIENT_MS = 5000

const ICONS: Record<Status, LucideIcon> = {
  idle: RefreshCw,
  checking: RefreshCw,
  available: Download,
  downloading: Download,
  downloaded: RotateCcw,
  none: CircleCheck,
  unsupported: Info,
  error: CircleAlert
}

// "Check for updates" in the desktop demo's header. A found update downloads by itself; once it's
// ready, the user is asked to restart (or it installs when the app is closed).
function UpdateControl(): React.JSX.Element | null {
  const updater = desktopUpdater()
  const { t } = useTranslation()
  const titleId = useId()
  const [state, setState] = useState<UpdateState>({ status: 'idle' })
  const [dialogOpen, setDialogOpen] = useState(false)

  useEffect(() => {
    if (!updater) return
    const show = (next: UpdateState, live: boolean): void => {
      // A result from before this page loaded (the check at start) isn't news: stay idle
      if (!live && TRANSIENT.includes(next.status)) return
      setState(next)
      // Asked once, when the download finishes; on later pages the button offers the restart
      if (live && next.status === 'downloaded') setDialogOpen(true)
    }
    void updater.state().then((current) => show(current, false))
    return updater.onStatus((next) => show(next, true))
  }, [updater])

  useEffect(() => {
    if (!TRANSIENT.includes(state.status)) return
    const timer = setTimeout(() => setState({ status: 'idle' }), TRANSIENT_MS)
    return () => clearTimeout(timer)
  }, [state.status])

  if (!updater) return null

  const busy =
    state.status === 'checking' || state.status === 'available' || state.status === 'downloading'
  const Icon = ICONS[state.status]
  const version = 'version' in state ? state.version : undefined

  const label = t(`updater.button.${state.status}`, {
    percent: state.status === 'downloading' ? state.percent : 0
  })

  const onClick = (): void => {
    if (state.status === 'downloaded') {
      setDialogOpen(true)
      return
    }
    setState({ status: 'checking' })
    void updater.check()
  }

  return (
    <>
      <button
        type="button"
        className={`btn btn-secondary btn-sm ${state.status === 'downloaded' ? 'border-brand-300 text-brand-800' : ''}`}
        disabled={busy}
        onClick={onClick}
        // The text hides on a phone's width: the button keeps it as its name
        aria-label={label}
        title={state.status === 'error' ? state.message : label}
      >
        <Icon size={16} className={state.status === 'checking' ? 'animate-spin' : ''} />
        <span className="max-sm:hidden" aria-hidden>
          {label}
        </span>
      </button>

      {dialogOpen && (
        <Modal labelledBy={titleId} onClose={() => setDialogOpen(false)} className="max-w-sm">
          <div className="mb-4 flex size-10 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
            <Download size={20} />
          </div>
          <h2 id={titleId} className="text-base font-semibold">
            {t('updater.dialog.title')}
          </h2>
          <p className="mt-1 text-sm text-stone-600">
            {version ? t('updater.dialog.body', { version }) : t('updater.dialog.bodyNoVersion')}
          </p>
          <div className="mt-6 flex justify-end gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setDialogOpen(false)}
            >
              {t('updater.dialog.later')}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              autoFocus
              onClick={() => void updater.install()}
            >
              {t('updater.dialog.restart')}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

export default UpdateControl
