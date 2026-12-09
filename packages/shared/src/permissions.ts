// Who may do what. Every account belongs to a transport company, to the government, or to the
// platform's operators (ops), and has one role; a role is a set of the permissions below. The lists are the single source for the API's
// checks (requirePermission), the database's CHECK on role_permissions, and the portals (useCan).
//
// A role's scope decides how far it reaches inside a company: a "branch" role (a clerk at a booth)
// sees and books the trips of its member's branch only; a "company" role sees every branch.

export const USER_KINDS = ['company', 'govt', 'ops'] as const
export type UserKind = (typeof USER_KINDS)[number]

export const COMPANY_PERMISSIONS = [
  'trips.view',
  // Create, edit and delete draft trips
  'trips.edit',
  // Generate the bill ID and refresh its payment
  'trips.bill',
  // Book a passenger trip from a saved template, and keep the templates
  'templates.use',
  'templates.manage',
  'fleet.view',
  'fleet.manage',
  'drivers.view',
  'drivers.manage',
  // The company's name, address and TIN (printed on its manifests as the carrier)
  'company.profile',
  'branches.manage',
  'members.manage',
  'roles.manage'
] as const
export type CompanyPermission = (typeof COMPANY_PERMISSIONS)[number]

export const GOVT_PERMISSIONS = [
  'govt.dashboard',
  'govt.search',
  'govt.exports',
  // The taxes and fees
  'govt.charges',
  // The validity margin and average speeds (Settings)
  'govt.settings',
  'govt.users',
  // Report an issued clearance (a trip's receipt and manifest) for a supervisor to review
  'govt.reports.create',
  // The Reports section: dismiss a report or revoke the clearance, and cancel a trip whose bill
  // isn't paid yet
  'govt.reports.review',
  // The Activity section: the latest trips and bills of every company, without revenue figures
  'govt.activity',
  // Company approvals: a new company's (or a changed TIN's) documents, approved or declined
  'govt.companies.review',
  // At a checkpoint: a manifest's receipt and full manifest online (driver, cargo or passengers),
  // opened from its QR code or its number
  'govt.checkpoint'
] as const
export type GovtPermission = (typeof GOVT_PERMISSIONS)[number]

// The platform's operators (ops.amd.gov.sd): AMD itself, not the government
export const OPS_PERMISSIONS = [
  // Revenue, trips and growth across the platform
  'ops.business',
  // The manifest fee (رسوم المنفيست): AMD's own fee, which only the platform admin sets
  'ops.fee',
  // The monthly statement of AMD's fees, for settling with the Ministry of Finance
  'ops.statements',
  // The system's technical health: sessions, the database, Redis, jobs
  'ops.system',
  // The companies' support tickets: read and resolve them
  'ops.support'
] as const
export type OpsPermission = (typeof OPS_PERMISSIONS)[number]

export const PERMISSIONS = [
  ...COMPANY_PERMISSIONS,
  ...GOVT_PERMISSIONS,
  ...OPS_PERMISSIONS
] as const
export type Permission = (typeof PERMISSIONS)[number]

export const isPermission = (value: unknown): value is Permission =>
  PERMISSIONS.includes(value as Permission)
export const isCompanyPermission = (value: unknown): value is CompanyPermission =>
  COMPANY_PERMISSIONS.includes(value as CompanyPermission)

// The permissions an account of each kind can hold: a role of another side grants nothing
export const KIND_PERMISSIONS: Record<UserKind, readonly Permission[]> = {
  company: COMPANY_PERMISSIONS,
  govt: GOVT_PERMISSIONS,
  ops: OPS_PERMISSIONS
}

// Doing something implies seeing it: ticking "Manage vehicles" also ticks "View vehicles"
const IMPLIES: Partial<Record<Permission, readonly Permission[]>> = {
  'trips.edit': ['trips.view'],
  'trips.bill': ['trips.view'],
  'templates.use': ['trips.edit'],
  'templates.manage': ['templates.use'],
  'fleet.manage': ['fleet.view'],
  'drivers.manage': ['drivers.view'],
  'govt.reports.review': ['govt.reports.create']
}

// The permissions with everything they imply, in the lists' order
export function withImplied<P extends Permission>(permissions: Iterable<P>): P[] {
  const set = new Set<Permission>(permissions)
  // Follows the chain: managing templates implies using them, which implies booking trips, …
  const queue = [...set]
  for (let permission = queue.pop(); permission; permission = queue.pop()) {
    for (const implied of IMPLIES[permission] ?? []) {
      if (!set.has(implied)) {
        set.add(implied)
        queue.push(implied)
      }
    }
  }
  return PERMISSIONS.filter((p) => set.has(p)) as P[]
}

// The company permissions grouped as the role editor shows them
export const COMPANY_PERMISSION_GROUPS: Record<string, readonly CompanyPermission[]> = {
  trips: ['trips.view', 'trips.edit', 'trips.bill', 'templates.use', 'templates.manage'],
  fleet: ['fleet.view', 'fleet.manage', 'drivers.view', 'drivers.manage'],
  company: ['company.profile', 'branches.manage', 'members.manage', 'roles.manage']
}

export const ROLE_SCOPES = ['branch', 'company'] as const
export type RoleScope = (typeof ROLE_SCOPES)[number]

// The roles every company starts with, and the government's three
export const BUILTIN_ROLE_KEYS = [
  'company_admin',
  'clerk',
  'accountant',
  'govt_admin',
  'govt_supervisor',
  'govt_agent',
  'govt_officer',
  'ops_admin',
  'ops_dev'
] as const
export type BuiltinRoleKey = (typeof BUILTIN_ROLE_KEYS)[number]

export const COMPANY_ROLE_KEYS = ['company_admin', 'clerk', 'accountant'] as const
// Highest first: the admin, the supervisor (reviews reports), the agent, the checkpoint officer
export const GOVT_ROLE_KEYS = [
  'govt_admin',
  'govt_supervisor',
  'govt_agent',
  'govt_officer'
] as const
export type GovtRoleKey = (typeof GOVT_ROLE_KEYS)[number]
// The platform's two accounts, one of each (migration 0020): the platform admin and the developer
export const OPS_ROLE_KEYS = ['ops_admin', 'ops_dev'] as const
export type OpsRoleKey = (typeof OPS_ROLE_KEYS)[number]
export const isOpsRoleKey = (value: unknown): value is OpsRoleKey =>
  OPS_ROLE_KEYS.includes(value as OpsRoleKey)

// The language a role's portal opens in when the user hasn't picked one (Arabic otherwise): the
// developer works in English
export const ROLE_DEFAULT_LANGUAGE: Partial<Record<BuiltinRoleKey, 'ar' | 'en'>> = {
  ops_admin: 'ar',
  ops_dev: 'en'
}

// Roles nobody can edit: their permissions come from here, not the database, so a permission
// added later reaches them at once
export const LOCKED_ROLE_KEYS: readonly BuiltinRoleKey[] = [
  'company_admin',
  'govt_admin',
  'govt_supervisor',
  'govt_agent',
  'govt_officer',
  'ops_admin',
  'ops_dev'
]

export const BUILTIN_ROLES: Record<
  BuiltinRoleKey,
  { kind: UserKind; scope: RoleScope; permissions: readonly Permission[] }
> = {
  company_admin: { kind: 'company', scope: 'company', permissions: COMPANY_PERMISSIONS },
  // Books trips at their own branch and bills them
  clerk: {
    kind: 'company',
    scope: 'branch',
    permissions: ['trips.view', 'trips.edit', 'trips.bill', 'templates.use']
  },
  // Follows every branch's trips and bills
  accountant: {
    kind: 'company',
    scope: 'company',
    permissions: ['trips.view', 'trips.bill', 'fleet.view', 'drivers.view']
  },
  govt_admin: { kind: 'govt', scope: 'company', permissions: GOVT_PERMISSIONS },
  // Reviews the reports agents file: dismisses them or revokes the clearance, and cancels trips
  // whose bill isn't paid yet. No dashboard or exports: revenue and bulk data are the admin's
  govt_supervisor: {
    kind: 'govt',
    scope: 'company',
    permissions: [
      'govt.search',
      'govt.activity',
      'govt.reports.create',
      'govt.reports.review',
      'govt.companies.review'
    ]
  },
  // Checks clearances: finds a trip, views it read-only and reports it
  govt_agent: {
    kind: 'govt',
    scope: 'company',
    permissions: ['govt.search', 'govt.activity', 'govt.reports.create']
  },
  // At a checkpoint: opens a manifest online from its QR code (signed in) or its number, nothing
  // else
  govt_officer: { kind: 'govt', scope: 'company', permissions: ['govt.checkpoint'] },
  // The platform admin: AMD's business figures, the manifest fee and the settlement statement
  ops_admin: {
    kind: 'ops',
    scope: 'company',
    permissions: ['ops.business', 'ops.fee', 'ops.statements']
  },
  // The developer: the system's technical health and the support tickets, no business figures
  ops_dev: { kind: 'ops', scope: 'company', permissions: ['ops.system', 'ops.support'] }
}

export const isBuiltinRoleKey = (value: unknown): value is BuiltinRoleKey =>
  BUILTIN_ROLE_KEYS.includes(value as BuiltinRoleKey)

// A role as the signed-in user and the role lists see it
export interface RoleSummary {
  id: number
  // Set for the built-in roles, whose names the portals translate; null for a company's own roles
  key: BuiltinRoleKey | null
  name: string
  scope: RoleScope
}
