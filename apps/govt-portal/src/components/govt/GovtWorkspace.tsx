import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Activity,
  BadgeCheck,
  Flag,
  LayoutDashboard,
  Percent,
  ScanLine,
  Search,
  SlidersHorizontal,
  UsersRound
} from 'lucide-react'
import type { Permission } from '@amd/shared/permissions'
import type { GovtSearchInput } from '@amd/shared/billing'
import TeamPanel from '@amd/ui/components/members/TeamPanel'
import SectionNav from '@amd/ui/components/ui/SectionNav'
import { useCan } from '@amd/ui/lib/account'
import ErrorBoundary from '@amd/ui/components/ErrorBoundary'
import { useGovtReference } from '@amd/ui/lib/queries'
import TripDetails from '@amd/ui/components/trips/TripDetails'
import ActivityPanel from './ActivityPanel'
import GovtDashboard from './GovtDashboard'
import GovtSearch from './GovtSearch'
import GovtSearchBar from './GovtSearchBar'
import ReportsPanel from './ReportsPanel'
import SettingsPanel from './SettingsPanel'
import TaxSettings from './TaxSettings'
import CompanyApprovals from './CompanyApprovals'
import CheckpointPanel from './CheckpointPanel'
import PricingRates from './PricingRates'
import { api } from '@amd/api-client'

type Section =
  'overview' | 'reports' | 'approvals' | 'activity' | 'checkpoint' | 'taxes' | 'settings' | 'users'

// Each section, and what the user's role needs to see it. The first one the user has is their
// home: the admin's overview, the supervisor's reports, the agent's activity, the checkpoint
// officer's checkpoint.
const SECTIONS: { id: Section; needs: Permission; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', needs: 'govt.dashboard', icon: LayoutDashboard },
  { id: 'reports', needs: 'govt.reports.review', icon: Flag },
  { id: 'approvals', needs: 'govt.companies.review', icon: BadgeCheck },
  { id: 'activity', needs: 'govt.activity', icon: Activity },
  { id: 'checkpoint', needs: 'govt.checkpoint', icon: ScanLine },
  { id: 'taxes', needs: 'govt.charges', icon: Percent },
  { id: 'settings', needs: 'govt.settings', icon: SlidersHorizontal },
  { id: 'users', needs: 'govt.users', icon: UsersRound }
]

const SECTION_LABELS: Record<Section, string> = {
  overview: 'govt.overview',
  reports: 'review.section.tab',
  approvals: 'approvals.tab',
  activity: 'govt.activity.tab',
  checkpoint: 'checkpoint.tab',
  taxes: 'govt.taxes.tab',
  settings: 'govt.settings.tab',
  users: 'members.tab'
}

// The sections where the trip search across every company sits above the content. The others have
// a search of their own for what they list (Users: the accounts; Taxes and fees: the charges).
const TRIP_SEARCH_SECTIONS: readonly (Section | null)[] = ['overview', 'reports', 'activity', null]

// Government home: for the admin the collection overview, the taxes and fees, the settings and the
// government accounts; for supervisors and the admin the reports on issued clearances and the
// companies waiting for approval; for everyone
// the latest trips and bills (Activity), a search across every company's trips, and a read-only view
// of any trip (where clearances are reported and reviewed)
function GovtWorkspace(): React.JSX.Element {
  const { t } = useTranslation()
  const can = useCan()
  const sections = SECTIONS.filter((s) => can(s.needs))
  const [section, setSection] = useState<Section | null>(sections[0]?.id ?? null)
  // Cached (lib/queries.ts), shared with the dashboard
  const reference = useGovtReference().data ?? null
  const [search, setSearch] = useState<GovtSearchInput | null>(null)
  const [openTrip, setOpenTrip] = useState<number | null>(null)

  return (
    <div className="flex flex-1 flex-col">
      {section !== null && (
        <SectionNav
          label={t('govt.sections')}
          sections={sections.map(({ id, icon }) => ({
            id,
            label: t(SECTION_LABELS[id]),
            icon
          }))}
          value={section}
          onChange={(next) => {
            setSection(next)
            setSearch(null)
            setOpenTrip(null)
          }}
        />
      )}
      {can('govt.search') && TRIP_SEARCH_SECTIONS.includes(section) && (
        <GovtSearchBar
          cities={reference?.cities ?? []}
          active={search !== null}
          onSearch={(input) => {
            setOpenTrip(null)
            setSearch(input)
          }}
          onClear={() => {
            setOpenTrip(null)
            setSearch(null)
          }}
        />
      )}

      {/* The dashboard and the search results stay mounted (hidden) behind an open trip, so
          going back keeps their filters and results */}
      <div className="mx-auto w-full max-w-6xl flex-1 p-6">
        {openTrip !== null && reference && (
          <TripDetails
            key={openTrip}
            tripId={openTrip}
            reference={reference}
            readOnly
            onBack={() => setOpenTrip(null)}
          />
        )}
        {search && (
          <div hidden={openTrip !== null}>
            <GovtSearch
              key={JSON.stringify(search)}
              input={search}
              cities={reference?.cities ?? []}
              onOpenTrip={setOpenTrip}
            />
          </div>
        )}
        <div hidden={openTrip !== null || search !== null}>
          {/* A section that fails to draw shows an error in its place */}
          <ErrorBoundary key={section}>
            {section === null ? (
              <SearchHome />
            ) : section === 'overview' ? (
              <GovtDashboard onOpenTrip={setOpenTrip} />
            ) : section === 'reports' ? (
              <ReportsPanel cities={reference?.cities ?? []} onOpenTrip={setOpenTrip} />
            ) : section === 'activity' ? (
              <ActivityPanel cities={reference?.cities ?? []} onOpenTrip={setOpenTrip} />
            ) : section === 'checkpoint' ? (
              <CheckpointPanel />
            ) : section === 'approvals' ? (
              <CompanyApprovals />
            ) : section === 'taxes' ? (
              <div className="flex flex-col gap-10">
                <TaxSettings />
                <PricingRates />
              </div>
            ) : section === 'settings' ? (
              <SettingsPanel />
            ) : (
              <TeamPanel side="govt" members={api.govt.users} />
            )}
          </ErrorBoundary>
        </div>
      </div>
    </div>
  )
}

// The home of an account with no section (the agent): what the search above finds
function SearchHome(): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-14 text-center">
      <Search size={28} className="text-stone-400" />
      <h2 className="text-lg font-semibold text-stone-800">{t('govt.search.home.title')}</h2>
      <p className="max-w-lg text-sm text-stone-500">{t('govt.search.home.body')}</p>
    </div>
  )
}

export default GovtWorkspace
