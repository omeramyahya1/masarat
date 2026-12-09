import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  FileSpreadsheet,
  LayoutDashboard,
  LifeBuoy,
  Map as MapIcon,
  Receipt,
  Server
} from 'lucide-react'
import type { Permission } from '@amd/shared/permissions'
import SectionNav from '@amd/ui/components/ui/SectionNav'
import ErrorBoundary from '@amd/ui/components/ErrorBoundary'
import { useCan } from '@amd/ui/lib/account'
import ManifestFeePanel from './ManifestFeePanel'
import OverviewPanel from './OverviewPanel'
import StatementsPanel from './StatementsPanel'
import SupportPanel from './SupportPanel'
import SystemPanel from './SystemPanel'
import TripsPanel from './TripsPanel'

type Section = 'overview' | 'trips' | 'fee' | 'statements' | 'system' | 'support'

// Each section, and what the account needs to see it: the platform admin has the first four, the
// developer the system and the support tickets
const SECTIONS: { id: Section; needs: Permission; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', needs: 'ops.business', icon: LayoutDashboard },
  { id: 'trips', needs: 'ops.business', icon: MapIcon },
  { id: 'fee', needs: 'ops.fee', icon: Receipt },
  { id: 'statements', needs: 'ops.statements', icon: FileSpreadsheet },
  { id: 'system', needs: 'ops.system', icon: Server },
  { id: 'support', needs: 'ops.support', icon: LifeBuoy }
]

// The platform operators' home (ops.amd.gov.sd): AMD's own figures, its manifest fee and the
// monthly statement for the platform admin; the system's health and the support tickets for the
// developer
function OpsWorkspace(): React.JSX.Element {
  const { t } = useTranslation()
  const can = useCan()
  const sections = SECTIONS.filter((s) => can(s.needs))
  const [section, setSection] = useState<Section | null>(sections[0]?.id ?? null)

  return (
    <div className="flex flex-1 flex-col">
      {sections.length > 1 && section !== null && (
        <SectionNav
          label={t('ops.sections')}
          sections={sections.map(({ id, icon }) => ({ id, label: t(`ops.tabs.${id}`), icon }))}
          value={section}
          onChange={setSection}
        />
      )}
      <div className="mx-auto w-full max-w-6xl flex-1 p-6">
        {/* A section that fails to draw shows an error in its place */}
        <ErrorBoundary key={section ?? 'none'}>
          {section === 'overview' ? (
            <OverviewPanel />
          ) : section === 'trips' ? (
            <TripsPanel />
          ) : section === 'fee' ? (
            <ManifestFeePanel />
          ) : section === 'statements' ? (
            <StatementsPanel />
          ) : section === 'system' ? (
            <SystemPanel />
          ) : section === 'support' ? (
            <SupportPanel />
          ) : null}
        </ErrorBoundary>
      </div>
    </div>
  )
}

export default OpsWorkspace
