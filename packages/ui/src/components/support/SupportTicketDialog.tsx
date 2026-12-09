import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck } from 'lucide-react'
import Modal from '../ui/Modal'
import SupportTicketForm from './SupportTicketForm'

// The support form in a dialog (from the popup that tells a company its account was declined);
// once sent, it says so and closes on the member's word
function SupportTicketDialog({
  initialSubject,
  onClose
}: {
  initialSubject?: string
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const titleId = useId()
  const [sent, setSent] = useState(false)

  return (
    <Modal labelledBy={titleId} className="max-w-lg" onClose={onClose}>
      <h2 id={titleId} className="mb-1 text-lg font-semibold text-stone-900">
        {t('support.dialog.title')}
      </h2>
      {sent ? (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <CircleCheck size={36} className="text-brand-700" />
          <p className="text-sm text-stone-700">{t('support.sent')}</p>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
      ) : (
        <>
          <p className="mb-4 text-sm text-stone-500">{t('support.dialog.body')}</p>
          <SupportTicketForm
            initialSubject={initialSubject}
            onSent={() => setSent(true)}
            onCancel={onClose}
          />
        </>
      )}
    </Modal>
  )
}

export default SupportTicketDialog
