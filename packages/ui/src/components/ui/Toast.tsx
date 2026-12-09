import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, X } from 'lucide-react'

// A short message at the top of the page that goes by itself (or with its close button). Announced
// politely to screen readers.
export function Toast({
  message,
  onClose,
  durationMs = 8000
}: {
  message: string
  onClose: () => void
  durationMs?: number
}): React.JSX.Element {
  const { t } = useTranslation()
  useEffect(() => {
    const timer = setTimeout(onClose, durationMs)
    return () => clearTimeout(timer)
  }, [onClose, durationMs])
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-50 flex justify-center px-4">
      <div
        role="status"
        className="pointer-events-auto flex max-w-lg items-start gap-3 rounded-xl border border-brand-100 bg-white px-4 py-3 text-sm text-stone-800 shadow-lg"
      >
        <CircleCheck size={20} className="mt-0.5 shrink-0 text-brand-700" />
        <span className="flex-1">{message}</span>
        <button
          type="button"
          className="icon-btn -m-1"
          aria-label={t('common.close')}
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
    </div>
  )
}

export default Toast
