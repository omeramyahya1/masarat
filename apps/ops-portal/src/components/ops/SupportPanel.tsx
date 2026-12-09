import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleCheck, LoaderCircle } from 'lucide-react'
import { DEFAULT_PAGE_SIZE, type PageSize } from '@amd/shared/paging'
import {
  MAX_TICKET_RESOLUTION,
  TICKET_STATUSES,
  type SupportErrorCode,
  type TicketRecord,
  type TicketStatus
} from '@amd/shared/support'
import { api } from '@amd/api-client'
import { FieldLabel, FormAlert } from '@amd/ui/components/form/fields'
import Modal from '@amd/ui/components/ui/Modal'
import Pagination from '@amd/ui/components/ui/Pagination'
import { Segmented } from '@amd/ui/components/ui/Segmented'
import { useFormat } from '@amd/ui/lib/format'
import { queryKeys, unwrap } from '@amd/ui/lib/query'
import { useMountedRef } from '@amd/ui/lib/useMountedRef'
import { useSessionState } from '@amd/ui/lib/useSessionState'
import { PanelHeader, QueryState } from './parts'

type StatusFilter = TicketStatus | 'all'

const STATUS_STYLES: Record<TicketStatus, string> = {
  open: 'bg-amber-50 text-amber-800',
  resolved: 'bg-brand-50 text-brand-800'
}

// The answer to a ticket, which resolves it
function ResolveDialog({
  ticket,
  onClose,
  onResolved
}: {
  ticket: TicketRecord
  onClose: () => void
  onResolved: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const titleId = useId()
  const noteId = useId()
  const mounted = useMountedRef()
  const [note, setNote] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<SupportErrorCode | 'unknown' | null>(null)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (!note.trim()) return setError('invalid_resolution')
    setPending(true)
    setError(null)
    try {
      const result = await api.ops.resolveTicket(ticket.id, { note })
      if (result.ok) return onResolved()
      if (mounted.current) setError(result.error)
    } catch {
      if (mounted.current) setError('unknown')
    }
    if (mounted.current) setPending(false)
  }

  return (
    <Modal labelledBy={titleId} className="max-w-lg" onClose={() => !pending && onClose()}>
      <h2 id={titleId} className="mb-1 text-lg font-semibold text-stone-900">
        {t('ops.support.resolveTitle')}
      </h2>
      <p className="mb-4 text-sm text-stone-500">
        <bdi>{ticket.subject}</bdi>
      </p>
      <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
        {error && <FormAlert message={t(`support.errors.${error}`)} />}
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor={noteId} label={t('ops.support.answer')} />
          <textarea
            id={noteId}
            className="input min-h-28"
            dir="auto"
            autoFocus
            maxLength={MAX_TICKET_RESOLUTION}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <p className="field-hint">{t('ops.support.answerHint')}</p>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? (
              <LoaderCircle size={16} className="animate-spin" />
            ) : (
              <CircleCheck size={16} />
            )}
            {t('ops.support.resolve')}
          </button>
        </div>
      </form>
    </Modal>
  )
}

// The developer reads the companies' support tickets (open first by default) and resolves them
function SupportPanel(): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const queryClient = useQueryClient()
  const [status, setStatus] = useSessionState<StatusFilter>('ops.support.status', 'open')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE)
  const [resolving, setResolving] = useState<TicketRecord | null>(null)
  const request = { status: status === 'all' ? undefined : status, page, pageSize }
  const query = useQuery({
    queryKey: queryKeys.opsTickets(request),
    queryFn: () => unwrap(api.ops.tickets(request)),
    placeholderData: keepPreviousData
  })
  const data = query.data

  return (
    <div className="flex flex-col gap-6">
      <PanelHeader title={t('ops.support.title')} subtitle={t('ops.support.subtitle')}>
        <Segmented
          label={t('ops.support.title')}
          options={[...TICKET_STATUSES, 'all' as const].map((value) => ({
            value,
            label: value === 'all' ? t('ops.support.filters.all') : t(`support.statuses.${value}`)
          }))}
          value={status}
          onChange={(next) => {
            setStatus(next)
            setPage(1)
          }}
        />
      </PanelHeader>

      {!data ? (
        <QueryState error={query.isError} />
      ) : data.rows.length === 0 ? (
        <p className="card py-12 text-center text-sm text-stone-500">{t('ops.support.empty')}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {data.rows.map((ticket) => (
              <li key={ticket.id} className="card flex flex-col gap-3 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <span className="font-semibold text-stone-900">
                      <bdi>{ticket.subject}</bdi>
                    </span>
                    <span className="text-xs text-stone-500">
                      {t('ops.support.from')}: <bdi>{ticket.fullName}</bdi> (
                      <bdi dir="ltr">{ticket.username}</bdi>)
                      {ticket.companyName && (
                        <>
                          {' · '}
                          <bdi>{ticket.companyName}</bdi>
                        </>
                      )}
                      {' · '}
                      {format.dateTime(ticket.createdAt)}
                    </span>
                    {ticket.phone && (
                      <span className="text-xs text-stone-500">
                        {t('ops.support.phone')}: <bdi dir="ltr">{ticket.phone}</bdi>
                      </span>
                    )}
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[ticket.status]}`}
                  >
                    {t(`support.statuses.${ticket.status}`)}
                  </span>
                </div>
                <p className="text-sm whitespace-pre-line text-stone-700" dir="auto">
                  {ticket.message}
                </p>
                {ticket.status === 'resolved' ? (
                  <div className="rounded-lg border border-brand-100 bg-brand-50/60 p-3 text-sm">
                    <span className="mb-1 block text-xs font-medium text-brand-800">
                      {t('ops.support.resolved', {
                        date: ticket.resolvedAt ? format.dateTime(ticket.resolvedAt) : ''
                      })}
                    </span>
                    <p className="whitespace-pre-line text-stone-800" dir="auto">
                      {ticket.resolutionNote}
                    </p>
                  </div>
                ) : (
                  <div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setResolving(ticket)}
                    >
                      <CircleCheck size={16} />
                      {t('ops.support.resolve')}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPage={setPage}
            onPageSize={(size) => {
              setPageSize(size)
              setPage(1)
            }}
          />
        </>
      )}

      {resolving && (
        <ResolveDialog
          ticket={resolving}
          onClose={() => setResolving(null)}
          onResolved={() => {
            setResolving(null)
            void queryClient.invalidateQueries({ queryKey: ['ops', 'tickets'] })
          }}
        />
      )}
    </div>
  )
}

export default SupportPanel
