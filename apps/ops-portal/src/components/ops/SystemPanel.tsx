import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { USER_KINDS } from '@masarat/shared/permissions'
import type { OpsSystem } from '@masarat/shared/ops'
import { parseDay } from '@masarat/shared/analytics'
import { api } from '@masarat/api-client'
import { Card } from '@masarat/ui/components/ui/Card'
import { useFormat } from '@masarat/ui/lib/format'
import { queryKeys, unwrap } from '@masarat/ui/lib/query'
import { PanelHeader, QueryState, RefreshButton } from './parts'

const GRAFANA_URL = import.meta.env.VITE_GRAFANA_URL?.trim() || null

// A green or red pill
function Status({ ok, label }: { ok: boolean; label: string }): React.JSX.Element {
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
        ok ? 'bg-brand-50 text-brand-800' : 'bg-red-50 text-red-800'
      }`}
    >
      {label}
    </span>
  )
}

// A label and its value on one line
function Row({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-stone-600">{label}</span>
      <span className="font-medium text-stone-900 tabular-nums">{children}</span>
    </div>
  )
}

// The settings the API copy that answered and each export worker run with, side by side. A
// worker's value that differs from the API's is marked: every process should agree. Read-only:
// settings change with a deploy (docs/deployment), not from here.
function ConfigCard({ config }: { config: OpsSystem['config'] }): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const processes = [config.api, ...(config.workers ?? [])]
  const valueOf = (index: number, name: string): string | undefined =>
    processes[index].settings.find((s) => s.name === name)?.value
  return (
    <Card title={t('ops.system.config.title')}>
      <p className="-mt-2 text-xs text-stone-500">{t('ops.system.config.hint')}</p>
      {config.workers === null && (
        <p className="text-xs text-stone-500">{t('ops.system.config.workersUnknown')}</p>
      )}
      <div className="-mx-5 overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('ops.system.config.setting')}</th>
              {processes.map((p) => (
                <th key={`${p.role}-${p.instance}`}>
                  <div>{t(`ops.system.config.roles.${p.role}`)}</div>
                  <div className="text-[11px] font-normal text-stone-400" dir="ltr">
                    {p.instance} · {format.time(p.at)}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {config.api.settings.map(({ name }) => (
              <tr key={name}>
                <td>
                  <code className="text-xs" dir="ltr">
                    {name}
                  </code>
                </td>
                {processes.map((p, index) => {
                  const value = valueOf(index, name)
                  const differs = index > 0 && value !== valueOf(0, name)
                  return (
                    <td
                      key={`${p.role}-${p.instance}`}
                      className={differs ? 'bg-amber-50 text-amber-900' : undefined}
                      title={differs ? t('ops.system.config.differs') : undefined}
                    >
                      <bdi className="font-mono text-xs break-all" dir="ltr">
                        {value ?? '—'}
                      </bdi>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

// The developer's status page: who is signed in, this API instance's health, the database, Redis,
// the export queue and the background jobs. Refreshed every 30 s; Grafana keeps the history.
function SystemPanel(): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const query = useQuery({
    queryKey: queryKeys.opsSystem,
    queryFn: () => unwrap(api.ops.system()),
    refetchInterval: 30_000
  })
  const data = query.data
  const unknown = t('ops.system.unknown')
  const bytes = (value: number | null): string =>
    value === null ? unknown : format.fileSize(value)
  const count = (value: number | null): string => (value === null ? unknown : format.number(value))

  return (
    <div className="flex flex-col gap-6">
      <PanelHeader title={t('ops.system.title')} subtitle={t('ops.system.subtitle')}>
        {GRAFANA_URL && (
          <a
            className="btn btn-secondary btn-sm"
            href={GRAFANA_URL}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink size={14} />
            {t('ops.system.grafana')}
          </a>
        )}
        <RefreshButton pending={query.isFetching} onClick={() => void query.refetch()} />
      </PanelHeader>

      {!data ? (
        <QueryState error={query.isError} />
      ) : (
        <>
          <p className="text-xs text-stone-500">
            {t('ops.system.checkedAt', { time: format.dateTime(data.checkedAt) })}
          </p>
          <div className="grid items-start gap-6 md:grid-cols-2 lg:grid-cols-3">
            <Card title={t('ops.system.sessions.title')}>
              <p className="-mt-2 text-xs text-stone-500">{t('ops.system.sessions.hint')}</p>
              {USER_KINDS.map((kind) => (
                <Row key={kind} label={t(`ops.system.sessions.${kind}`)}>
                  {data.sessions ? format.number(data.sessions[kind]) : unknown}
                </Row>
              ))}
              <div className="border-t border-stone-100 pt-3">
                <p className="mb-2 text-xs font-medium text-stone-600">
                  {t('ops.system.sessions.opsOnline')}
                </p>
                {data.opsOnline === null ? (
                  <p className="text-sm text-stone-500">{unknown}</p>
                ) : data.opsOnline.length === 0 ? (
                  <p className="text-sm text-stone-500">{t('ops.system.sessions.none')}</p>
                ) : (
                  <ul className="flex flex-col gap-1 text-sm">
                    {data.opsOnline.map((user) => (
                      <li key={user.username} className="flex justify-between gap-2">
                        <bdi className="font-medium text-stone-900">{user.username}</bdi>
                        <span className="text-stone-500">{t(`roles.${user.role}`)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>

            <Card title={t('ops.system.health.title')}>
              {Object.entries(data.health).map(([name, state]) => (
                <Row key={name} label={name}>
                  <Status ok={state === 'ok'} label={t(`ops.system.health.${state}`)} />
                </Row>
              ))}
            </Card>

            <Card title={t('ops.system.database.title')}>
              <Row label={t('ops.system.database.size')}>{bytes(data.database.sizeBytes)}</Row>
              <Row label={t('ops.system.database.connections')}>
                {format.number(data.database.connections.reduce((sum, c) => sum + c.count, 0))}
              </Row>
              <ul className="flex flex-col gap-1 ps-3 text-xs text-stone-500">
                {data.database.connections.map((c) => (
                  <li key={c.state} className="flex justify-between">
                    <span>{c.state}</span>
                    <span className="tabular-nums">{format.number(c.count)}</span>
                  </li>
                ))}
              </ul>
              <Row label={t('ops.system.database.replica')}>
                {!data.database.replica.configured
                  ? t('ops.system.database.notConfigured')
                  : data.database.replica.lagSeconds === null
                    ? t('ops.system.database.lagUnknown')
                    : t('ops.system.database.lag', {
                        seconds: format.number(Math.round(data.database.replica.lagSeconds))
                      })}
              </Row>
            </Card>

            <Card title={t('ops.system.redis.title')}>
              <Row label={t('ops.system.redis.memory')}>{bytes(data.redis.usedMemoryBytes)}</Row>
            </Card>

            <Card title={t('ops.system.queue.title')}>
              <Row label={t('ops.system.queue.queued')}>{count(data.exportQueue.queued)}</Row>
              <Row label={t('ops.system.queue.running')}>{count(data.exportQueue.running)}</Row>
            </Card>

            <Card title={t('ops.system.aggregates.title')}>
              <p className="text-sm text-stone-700">
                {data.aggregatedThrough
                  ? t('ops.system.aggregates.through', {
                      day: format.date(parseDay(data.aggregatedThrough)?.getTime() ?? 0)
                    })
                  : t('ops.system.aggregates.none')}
              </p>
              <p className="text-sm text-stone-700">
                {data.summaryStale === null
                  ? unknown
                  : data.summaryStale
                    ? t('ops.system.aggregates.stale')
                    : t('ops.system.aggregates.fresh')}
              </p>
            </Card>
          </div>

          <Card title={t('ops.system.jobs.title')}>
            <div className="-mx-5 overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('ops.system.jobs.job')}</th>
                    <th>{t('ops.system.jobs.lastRun')}</th>
                    <th>{t('ops.system.jobs.result')}</th>
                    <th className="text-end">{t('ops.system.jobs.took')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.jobs.map((job) => (
                    <tr key={job.name}>
                      <td>
                        <code className="text-xs" dir="ltr">
                          {job.name}
                        </code>
                      </td>
                      <td className="whitespace-nowrap">
                        {job.run ? format.dateTime(job.run.at) : t('ops.system.jobs.never')}
                      </td>
                      <td>
                        {job.run && (
                          <Status
                            ok={job.run.ok}
                            label={t(`ops.system.jobs.${job.run.ok ? 'ok' : 'failed'}`)}
                          />
                        )}
                      </td>
                      <td className="text-end tabular-nums">
                        {job.run ? `${format.number(job.run.ms)} ms` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <ConfigCard config={data.config} />
        </>
      )}
    </div>
  )
}

export default SystemPanel
