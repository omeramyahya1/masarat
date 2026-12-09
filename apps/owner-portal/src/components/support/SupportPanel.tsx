import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { LoaderCircle } from 'lucide-react'
import type { TicketRecord } from '@amd/shared/support'
import { api } from '@amd/api-client'
import { FormAlert } from '@amd/ui/components/form/fields'
import { Card } from '@amd/ui/components/ui/Card'
import SupportTicketForm from '@amd/ui/components/support/SupportTicketForm'
import { useFormat } from '@amd/ui/lib/format'
import { queryKeys, unwrap } from '@amd/ui/lib/query'

const STATUS_STYLES = {
  open: 'bg-amber-50 text-amber-800',
  resolved: 'bg-brand-50 text-brand-800'
} as const

// Any member writes to AMD's support and follows their tickets: open, or resolved with the
// developer's answer
function SupportPanel(): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const [sent, setSent] = useState(false)
  const tickets = useQuery({
    queryKey: queryKeys.supportTickets,
    queryFn: () => unwrap(api.support.list())
  })

  return (
    <section className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-semibold text-stone-900">{t('support.title')}</h2>
        <p className="max-w-2xl text-sm text-stone-500">{t('support.subtitle')}</p>
      </div>

      <Card title={t('support.newTicket')}>
        {sent && <FormAlert tone="success" message={t('support.sent')} />}
        <SupportTicketForm onSent={() => setSent(true)} />
      </Card>

      <Card title={t('support.mine')}>
        {!tickets.data ? (
          tickets.isError ? (
            <FormAlert message={t('support.errors.unknown')} />
          ) : (
            <div className="flex justify-center py-6 text-stone-400">
              <LoaderCircle className="animate-spin" />
            </div>
          )
        ) : tickets.data.length === 0 ? (
          <p className="py-6 text-center text-sm text-stone-500">{t('support.none')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-stone-100">
            {tickets.data.map((ticket: TicketRecord) => (
              <li key={ticket.id} className="flex flex-col gap-2 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-stone-900">
                    <bdi>{ticket.subject}</bdi>
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[ticket.status]}`}
                  >
                    {t(`support.statuses.${ticket.status}`)}
                  </span>
                </div>
                <span className="text-xs text-stone-500">
                  {t('support.sentAt', { date: format.dateTime(ticket.createdAt) })}
                </span>
                <p className="text-sm whitespace-pre-line text-stone-700" dir="auto">
                  {ticket.message}
                </p>
                {ticket.resolutionNote && (
                  <div className="rounded-lg border border-brand-100 bg-brand-50/60 p-3 text-sm">
                    <span className="mb-1 block text-xs font-medium text-brand-800">
                      {t('support.answer', {
                        date: ticket.resolvedAt ? format.dateTime(ticket.resolvedAt) : ''
                      })}
                    </span>
                    <p className="whitespace-pre-line text-stone-800" dir="auto">
                      {ticket.resolutionNote}
                    </p>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  )
}

export default SupportPanel
