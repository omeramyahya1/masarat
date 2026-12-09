// The signed-in account as the rest of the API sees it: its company, role, branch and permissions,
// loaded with every request (services/sessions.ts finds the user, the session middleware calls
// accountOf). The scope helpers turn it into what the trip services filter by.
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { eq, type SQL } from 'drizzle-orm'
import {
  branches,
  companies,
  getDb,
  manifests,
  rolePermissions,
  roles,
  users,
  type User
} from '../db'
import type { AuthUser, BranchSummary, CompanyProfile } from '@amd/shared/auth'
import {
  BUILTIN_ROLES,
  KIND_PERMISSIONS,
  LOCKED_ROLE_KEYS,
  isPermission,
  withImplied,
  type Permission,
  type RoleSummary
} from '@amd/shared/permissions'
import type { Branch, Company, Role } from '../db'

export const toCompanyProfile = (company: Company): CompanyProfile => ({
  id: company.id,
  name: company.name,
  address: company.address,
  tin: company.tin,
  status: company.status,
  reviewedAt: company.reviewedAt?.getTime() ?? null,
  reviewComment: company.reviewComment
})

export const toBranchSummary = (branch: Branch): BranchSummary => ({
  id: branch.id,
  name: branch.name,
  cityId: branch.cityId,
  active: branch.active
})

export const toRoleSummary = (role: Role): RoleSummary => ({
  id: role.id,
  key: role.key,
  name: role.name,
  scope: role.scope
})

export const isLockedRole = (role: Pick<Role, 'key'>): boolean =>
  role.key !== null && LOCKED_ROLE_KEYS.includes(role.key)

// A role's permissions: a locked built-in role's from the code, any other's from role_permissions
export async function permissionsOf(role: Role): Promise<Permission[]> {
  if (role.key !== null && isLockedRole(role)) return [...BUILTIN_ROLES[role.key].permissions]
  const rows = await getDb()
    .select({ permission: rolePermissions.permission })
    .from(rolePermissions)
    .where(eq(rolePermissions.roleId, role.id))
  return withImplied(rows.map((r) => r.permission).filter(isPermission))
}

export async function accountOf(user: User): Promise<AuthUser> {
  const [row] = await getDb()
    .select({ role: roles, company: companies, branch: branches })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .leftJoin(companies, eq(users.companyId, companies.id))
    .leftJoin(branches, eq(users.branchId, branches.id))
    .where(eq(users.id, user.id))
    .limit(1)
  const permissions = await permissionsOf(row.role)
  return {
    id: user.id,
    username: user.username,
    kind: user.kind,
    fullName: user.fullName,
    phone: user.phone,
    company: row.company ? toCompanyProfile(row.company) : null,
    role: toRoleSummary(row.role),
    branch: row.role.scope === 'branch' && row.branch ? toBranchSummary(row.branch) : null,
    // A role of another side can't grant anything here (the CHECKs and services prevent it)
    permissions: permissions.filter((p) => KIND_PERMISSIONS[user.kind].includes(p)),
    mustChangePassword: user.mustChangePassword,
    // Approved since the member last saw it (a company approved by a migration has no review date)
    approvalNotice:
      row.company?.status === 'approved' &&
      row.company.reviewedAt !== null &&
      (user.reviewSeenAt === null || user.reviewSeenAt < row.company.reviewedAt)
  }
}

export async function accountById(userId: number): Promise<AuthUser | null> {
  const [user] = await getDb().select().from(users).where(eq(users.id, userId)).limit(1)
  return user ? accountOf(user) : null
}

// What a company member sees: their company, and only their branch when their role is
// branch-scoped
export interface CompanyScope {
  companyId: number
  branchId: number | null
}

// The trip services take a company scope, or null for the government's read-only view of every
// company
export type TripScope = CompanyScope | null

export function scopeOf(account: AuthUser): CompanyScope {
  if (!account.company) throw new Error('Not a company account')
  // A branch-scoped member always has a branch (services/members.ts); 0 matches no trip
  const branchId = account.role.scope === 'branch' ? (account.branch?.id ?? 0) : null
  return { companyId: account.company.id, branchId }
}

// The trips a scope may see, as a condition on manifests alone: a branch-scoped member's branch,
// or the company's trips. A branch is one company's (createTrip books only at the company's own
// branches), so the branch alone is enough, and a count reads only the (branch_id, departure_at)
// index; a company-wide member's reads (company_id, departure_at). Null (the government) sees
// every trip.
// `trips` is the live manifests table (writes) or the all_manifests view (reads that also reach
// archived trips)
export function tripScopeCondition(
  scope: TripScope,
  trips: { companyId: AnyPgColumn; branchId: AnyPgColumn } = manifests
): SQL | undefined {
  if (scope === null) return undefined
  return scope.branchId === null
    ? eq(trips.companyId, scope.companyId)
    : eq(trips.branchId, scope.branchId)
}
