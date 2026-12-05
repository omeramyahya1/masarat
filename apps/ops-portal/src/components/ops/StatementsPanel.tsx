import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Download, FileSpreadsheet, LoaderCircle, X } from 'lucide-react'
import type { ExportJobStatus } from '@masarat/shared/exports'
import type { FleetErrorCode } from '@masarat/shared/fleet'
import { STATEMENT_LABEL_KEYS, type StatementLabelKey } from '@masarat/shared/ops'
import { api } from '@masarat/api-client'
import { FormAlert } from '@masarat/ui/components/form/fields'
import { useFormat } from '@masarat/ui/lib/format'
import { queryKeys, unwrap } from '@masarat/ui/lib/query'
import { saveFile } from '@masarat/ui/lib/saveFile'
import { useMountedRef } from '@masarat/ui/lib/useMountedRef'
import { PanelHeader } from './parts'

const IN_PROGRESS: readonly ExportJobStatus[] = ['queued', 'running']

// This month, as YYYY-MM
const thisMonth = (): string => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

const FIRST_YEAR = 2020
const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))

// A month that hasn't started yet becomes this month
const clampMonth = (value: string): string => (value > thisMonth() ? thisMonth() : value)

// Last month: the usual one to settle
const lastMonth = (): string => {
  const now = new Date()
  const date = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

// The platform admin's monthly revenue statement: a month of Masarat's manifest fees as an Excel
// workbook, to ask the Ministry of Finance to transfer them. The export worker prepares it; this
// follows it (every 2 s while it waits or is prepared) and saves the file once it's ready.
function StatementsPanel(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const format = useFormat()
  const queryClient = useQueryClient()
  const mounted = useMountedRef()
  const monthId = useId()
  const [month, setMonth] = useState(lastMonth)
  const monthName = new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar-SD-u-nu-latn' : 'en-US', {
    month: 'long',
    timeZone: 'UTC'
  })
  // From 2020 to this year
  const years = Array.from({ length: Number(thisMonth().slice(0, 4)) - FIRST_YEAR + 1 }, (_, i) =>
    String(Number(thisMonth().slice(0, 4)) - i)
  )
  const [includeBills, setIncludeBills] = useState(true)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<FleetErrorCode | null>(null)
  const [downloaded, setDownloaded] = useState<string | null>(null)
  // The statement started here is saved as soon as it's ready, once
  const [startedHere, setStartedHere] = useState<string | null>(null)
  const autoSaved = useRef<string | null>(null)

  const job = useQuery({
    queryKey: queryKeys.statementJob,
    queryFn: () => unwrap(api.ops.statements.current()),
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchInterval: (query) =>
      query.state.data && IN_PROGRESS.includes(query.state.data.status) ? 2_000 : false
  })
  const current = job.data ?? null
  const inProgress = current !== null && IN_PROGRESS.includes(current.status)

  // The workbook's words, always in Arabic (it goes to the ministry)
  const labels = useMemo(() => {
    const ar = i18n.getFixedT('ar')
    return Object.fromEntries(
      STATEMENT_LABEL_KEYS.map((key) => [key, ar(`ops.statements.file.${key}`)])
    ) as Record<StatementLabelKey, string>
  }, [i18n])

  const saveStatement = async (id: string): Promise<void> => {
    try {
      const response = await api.ops.statements.file(id)
      if (!response.ok) {
        if (mounted.current) setError(response.error as FleetErrorCode)
        return
      }
      saveFile(response.data)
      if (mounted.current) {
        setError(null)
        setDownloaded(response.data.fileName)
      }
    } catch {
      if (mounted.current) setError('unknown')
    }
  }

  // The statement started here is saved once it's ready
  useEffect(() => {
    if (
      current?.status === 'done' &&
      current.id === startedHere &&
      autoSaved.current !== current.id
    ) {
      autoSaved.current = current.id
      void saveStatement(current.id)
    }
  })

  const start = async (): Promise<void> => {
    setStarting(true)
    setError(null)
    setDownloaded(null)
    try {
      const result = await api.ops.statements.start({ month, includeBills, labels })
      if (!mounted.current) return
      if (result.ok) {
        setStartedHere(result.data.id)
        // A status read started before mustn't land after it and hide the new job
        await queryClient.cancelQueries({ queryKey: queryKeys.statementJob })
        queryClient.setQueryData(queryKeys.statementJob, result.data)
      } else setError(result.error as FleetErrorCode)
    } catch {
      if (mounted.current) setError('unknown')
    } finally {
      if (mounted.current) setStarting(false)
    }
  }

  const cancel = async (id: string): Promise<void> => {
    try {
      const result = await api.ops.statements.cancel(id)
      if (!mounted.current) return
      if (result.ok) {
        await queryClient.cancelQueries({ queryKey: queryKeys.statementJob })
        queryClient.setQueryData(queryKeys.statementJob, result.data)
      } else setError(result.error as FleetErrorCode)
    } catch {
      if (mounted.current) setError('unknown')
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PanelHeader title={t('ops.statements.title')} subtitle={t('ops.statements.subtitle')} />

      <div className="card flex flex-col gap-5 p-5">
        <div className="flex flex-wrap items-end gap-4">
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium text-stone-700">
              {t('ops.statements.month')}
            </legend>
            {/* A month and a year of their own, not the browser's month input, which follows the
                computer's locale */}
            <div className="flex gap-2">
              <select
                id={monthId}
                className="input w-36"
                aria-label={t('common.month')}
                value={month.slice(5, 7)}
                onChange={(e) => setMonth(clampMonth(`${month.slice(0, 4)}-${e.target.value}`))}
              >
                {MONTHS.map((m) => (
                  <option key={m} value={m}>
                    {m} · {monthName.format(Date.UTC(2026, Number(m) - 1, 1))}
                  </option>
                ))}
              </select>
              <select
                className="input w-28 tabular-nums"
                aria-label={t('common.year')}
                value={month.slice(0, 4)}
                onChange={(e) => setMonth(clampMonth(`${e.target.value}-${month.slice(5, 7)}`))}
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </fieldset>
          <label className="flex items-center gap-2 pb-2 text-sm text-stone-700">
            <input
              type="checkbox"
              checked={includeBills}
              onChange={(e) => setIncludeBills(e.target.checked)}
            />
            {t('ops.statements.includeBills')}
          </label>
        </div>
        <p className="text-xs text-stone-500">{t('ops.statements.note')}</p>
        <div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={starting || inProgress}
            onClick={() => void start()}
          >
            {starting ? (
              <LoaderCircle size={16} className="animate-spin" />
            ) : (
              <FileSpreadsheet size={16} />
            )}
            {t('ops.statements.prepare')}
          </button>
        </div>
      </div>

      {error && (
        <FormAlert
          message={
            error === 'export_too_large_for_excel'
              ? t('ops.statements.tooLarge')
              : t(`fleet.errors.${error}`)
          }
        />
      )}

      {current && (
        <div className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
          <span className="flex items-center gap-2 text-stone-700">
            {inProgress && <LoaderCircle size={16} className="animate-spin text-brand-700" />}
            {current.status === 'queued'
              ? current.ahead
                ? t('ops.statements.queued', { value: format.number(current.ahead) })
                : t('ops.statements.queuedNext')
              : current.status === 'running'
                ? t('ops.statements.running')
                : current.status === 'done'
                  ? downloaded
                    ? t('ops.statements.downloaded', { name: downloaded })
                    : t('ops.statements.ready', { name: current.fileName })
                  : current.status === 'cancelled'
                    ? t('ops.statements.cancelled')
                    : current.error === 'export_too_large_for_excel'
                      ? t('ops.statements.tooLarge')
                      : t('ops.statements.failed')}
          </span>
          {inProgress ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void cancel(current.id)}
            >
              <X size={14} />
              {t('ops.statements.cancel')}
            </button>
          ) : current.status === 'done' ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void saveStatement(current.id)}
            >
              <Download size={14} />
              {t('ops.statements.download')}
            </button>
          ) : null}
        </div>
      )}
    </div>
  )
}

export default StatementsPanel
