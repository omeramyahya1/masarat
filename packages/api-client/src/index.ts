// The typed client the web apps use to reach the API, over fetch with the session cookie. Its
// shape follows the Electron MVP's window.api, except where the desktop did things natively: files
// are uploaded and downloaded, and documents print from the browser.
import type {
  AuthErrorCode,
  AuthResult,
  AuthUser,
  ChangePasswordInput,
  CompanyInput,
  CompanyProfile,
  LogInInput,
  ProfileInput,
  SignUpInput
} from '@amd/shared/auth'
import type {
  BranchInput,
  BranchRecord,
  IssuedPassword,
  MemberRecord,
  MemberResult,
  MemberRoleInput,
  NewMemberInput,
  RoleInput,
  RoleRecord
} from '@amd/shared/members'
import type {
  DocumentType,
  DriverInput,
  DriverRecord,
  FleetResult,
  StagedDocument,
  TripInput,
  TripRecord,
  TripReferenceData,
  TripSuggestions,
  TripListQuery,
  VehicleInput,
  VehicleRecord
} from '@amd/shared/fleet'
import type { Page } from '@amd/shared/paging'
import type {
  GovtSearchInput,
  GovtSearchResult,
  ActivityBill,
  ActivityQuery,
  ActivityTrip,
  ManifestVerification,
  TripDetails
} from '@amd/shared/billing'
import type { DashboardData, DashboardHistory, DashboardToday } from '@amd/shared/dashboard'
import type {
  CancelTripInput,
  DecisionInput,
  DismissInput,
  ReportInput,
  ReportListQuery,
  ReportListRow
} from '@amd/shared/reviews'
import type { AnalyticsFilters, DashboardView, CompanyOption } from '@amd/shared/analytics'
import type { ExportInput, ExportJob, ExportRows } from '@amd/shared/exports'
import type { SystemSettings } from '@amd/shared/settings'
import type {
  ApproveInput,
  CompanyReviewDetails,
  CompanyReviewListQuery,
  CompanyReviewRecord,
  CompanyReviewResult,
  DeclineInput,
  OwnVerification,
  VerificationFields
} from '@amd/shared/companyReview'
import type {
  ResolveTicketInput,
  SupportResult,
  TicketInput,
  TicketListQuery,
  TicketRecord
} from '@amd/shared/support'
import type {
  ChargeInput,
  ChargesView,
  PricingCode,
  PricingRateInput,
  PricingView
} from '@amd/shared/tax'
import type {
  ManifestFeeInput,
  ManifestFeeView,
  OpsOverview,
  OpsPeriod,
  OpsReference,
  OpsSystem,
  OpsTripLevel,
  OpsTrips,
  RevenueStatementInput
} from '@amd/shared/ops'
import type { TemplateInput, TemplateRecord } from '@amd/shared/templates'

export interface FleetAPI {
  listVehicles: () => Promise<FleetResult<VehicleRecord[]>>
  addVehicle: (input: VehicleInput) => Promise<FleetResult<VehicleRecord>>
  updateVehicle: (id: number, input: VehicleInput) => Promise<FleetResult<VehicleRecord>>
  deleteVehicle: (id: number) => Promise<FleetResult<null>>
  listDrivers: () => Promise<FleetResult<DriverRecord[]>>
  addDriver: (input: DriverInput) => Promise<FleetResult<DriverRecord>>
  updateDriver: (id: number, input: DriverInput) => Promise<FleetResult<DriverRecord>>
  deleteDriver: (id: number) => Promise<FleetResult<null>>
}

export interface TripsAPI {
  getReferenceData: () => Promise<FleetResult<TripReferenceData>>
  // One page of the company's trips (a branch member's: their branch's), searched, filtered,
  // sorted and grouped by the API
  list: (query: TripListQuery) => Promise<FleetResult<Page<TripRecord>>>
  // Earlier senders, receivers and packing types, for the trip form
  suggestions: () => Promise<FleetResult<TripSuggestions>>
  create: (input: TripInput) => Promise<FleetResult<TripRecord>>
  // Drafts only
  update: (id: number, input: TripInput) => Promise<FleetResult<TripRecord>>
  // Drafts only; removes the trip for good
  delete: (id: number) => Promise<FleetResult<null>>
}

export interface BillingAPI {
  getTrip: (manifestId: number) => Promise<FleetResult<TripDetails>>
  // incomplete_manifest until missingForBilling is empty
  generate: (manifestId: number) => Promise<FleetResult<TripDetails>>
  refresh: (manifestId: number) => Promise<FleetResult<TripDetails>>
  // Demo only: pays the bill at the simulated E-Sali
  simulatePayment: (manifestId: number) => Promise<FleetResult<null>>
}

// A file the API sent, with the name it should be saved under
export interface DownloadedFile {
  blob: Blob
  fileName: string
}

// Passenger trip templates: listed with templates.use, kept with templates.manage
export interface TemplatesAPI {
  list: () => Promise<FleetResult<TemplateRecord[]>>
  create: (input: TemplateInput) => Promise<FleetResult<TemplateRecord>>
  update: (id: number, input: TemplateInput) => Promise<FleetResult<TemplateRecord>>
  delete: (id: number) => Promise<FleetResult<null>>
}

export interface DocumentsAPI {
  // Uploads a file the member chose; it's staged until the trip is saved
  upload: (docType: DocumentType, file: File) => Promise<FleetResult<StagedDocument>>
  // A saved attachment, for the preview
  file: (documentId: number) => Promise<FleetResult<DownloadedFile>>
}

// The accounts an admin manages: a company's Team (members.manage), or the government's Users
// (govt.users). The same calls on either side.
export interface MembersAPI {
  list: () => Promise<MemberResult<MemberRecord[]>>
  // The roles that can be given
  roles: () => Promise<MemberResult<RoleRecord[]>>
  create: (input: NewMemberInput) => Promise<MemberResult<IssuedPassword>>
  disable: (id: number) => Promise<MemberResult<MemberRecord>>
  enable: (id: number) => Promise<MemberResult<MemberRecord>>
  resetPassword: (id: number) => Promise<MemberResult<IssuedPassword>>
  changeRole: (id: number, input: MemberRoleInput) => Promise<MemberResult<MemberRecord>>
}

// The company's own administration
export interface CompanyAPI {
  // company.profile: the name and address printed on its manifests (the TIN changes only through
  // a new review)
  update: (
    input: CompanyInput
  ) => Promise<{ ok: true; data: CompanyProfile } | { ok: false; error: AuthErrorCode }>
  // Its verification: the status and the latest review (every member)
  verification: () => Promise<CompanyReviewResult<OwnVerification>>
  // company.profile: its documents again, after a decline or to change the TIN
  submitVerification: (
    fields: VerificationFields,
    files: { idDocument: File; taxCertificate: File }
  ) => Promise<CompanyReviewResult<null>>
  // Every member can list them
  branches: () => Promise<MemberResult<BranchRecord[]>>
  addBranch: (input: BranchInput) => Promise<MemberResult<BranchRecord>>
  updateBranch: (id: number, input: BranchInput) => Promise<MemberResult<BranchRecord>>
  // roles.manage; a built-in role can't be deleted, the company admin's can't be edited
  roles: () => Promise<MemberResult<RoleRecord[]>>
  addRole: (input: RoleInput) => Promise<MemberResult<RoleRecord>>
  updateRole: (id: number, input: RoleInput) => Promise<MemberResult<RoleRecord>>
  deleteRole: (id: number) => Promise<MemberResult<null>>
  members: MembersAPI
}

// Government portal → Company approvals (govt.companies.review)
export interface CompanyReviewsAPI {
  list: (query: CompanyReviewListQuery) => Promise<CompanyReviewResult<Page<CompanyReviewRecord>>>
  get: (id: number) => Promise<CompanyReviewResult<CompanyReviewDetails>>
  documentFile: (documentId: number) => Promise<FleetResult<DownloadedFile>>
  approve: (id: number, input: ApproveInput) => Promise<CompanyReviewResult<CompanyReviewDetails>>
  decline: (id: number, input: DeclineInput) => Promise<CompanyReviewResult<CompanyReviewDetails>>
}

export interface GovtAPI {
  users: MembersAPI
  companyReviews: CompanyReviewsAPI
  // A checkpoint officer: a manifest online (receipt and full manifest), by its QR code's token or
  // its MNF-, PSG- or MSR- number
  checkpoint: {
    byToken: (token: string) => Promise<FleetResult<TripDetails>>
    byNumber: (number: string) => Promise<FleetResult<TripDetails>>
  }
  getReferenceData: () => Promise<FleetResult<TripReferenceData>>
  dashboard: (filters: AnalyticsFilters, view: DashboardView) => Promise<FleetResult<DashboardData>>
  // The dashboard in two parts the portal adds together (mergeDashboard): whole past days from the
  // nightly aggregates, and today
  dashboardHistory: (
    filters: AnalyticsFilters,
    view: DashboardView
  ) => Promise<FleetResult<DashboardHistory>>
  dashboardToday: (
    filters: AnalyticsFilters,
    view: DashboardView
  ) => Promise<FleetResult<DashboardToday>>
  listCompanies: () => Promise<FleetResult<CompanyOption[]>>
  // Trips of every company by bill ID, receipt/manifest number, trip number, plate, name or route
  // One page of the matches (input.page, input.pageSize)
  search: (input: GovtSearchInput) => Promise<FleetResult<Page<GovtSearchResult>>>
  // The Activity section: the latest trips booked and bills issued, a page at a time
  activity: {
    trips: (query: ActivityQuery) => Promise<FleetResult<Page<ActivityTrip>>>
    bills: (query: ActivityQuery) => Promise<FleetResult<Page<ActivityBill>>>
  }
  // Any company's trip, read-only
  getTrip: (manifestId: number) => Promise<FleetResult<TripDetails>>
  // Any trip's attachment, for the preview
  documentFile: (documentId: number) => Promise<FleetResult<DownloadedFile>>
  // Raw data (trips, bills, cargo items, passengers, tax lines): prepared by the export worker.
  // Queue one, follow it until it's done, then download its file (one Excel or CSV file, or a ZIP
  // of several, kept an hour). One at a time per account (export_in_progress).
  exports: ExportsAPI
  // The validity margin and average speeds (government admins)
  settings: () => Promise<FleetResult<SystemSettings>>
  updateSettings: (input: SystemSettings) => Promise<FleetResult<SystemSettings>>
  // The taxes and fees and their change log (government admins)
  charges: () => Promise<FleetResult<ChargesView>>
  // Each change is logged under the signed-in admin
  addCharge: (input: ChargeInput) => Promise<FleetResult<ChargesView>>
  updateCharge: (id: number, input: ChargeInput) => Promise<FleetResult<ChargesView>>
  // The pricing rates and their change log (government admins); each change is logged
  pricing: () => Promise<FleetResult<PricingView>>
  updatePricingRate: (
    code: PricingCode,
    input: PricingRateInput
  ) => Promise<FleetResult<PricingView>>
  // Demo only: rebuilds the seeded demo companies' data
  regenerateDemoData: () => Promise<FleetResult<null>>
  // Reports on issued clearances; each change answers the trip's page
  reports: ReportsAPI
  // A supervisor cancels a trip whose bill isn't paid yet
  cancelTrip: (manifestId: number, input: CancelTripInput) => Promise<FleetResult<TripDetails>>
}

// Government portal → Export → Data (services/exportQueue.ts)
export interface ExportsAPI {
  start: (input: ExportInput) => Promise<FleetResult<ExportJob>>
  // Queued (with how many are ahead), being prepared, done, failed (with the counts for the size
  // limits) or cancelled
  status: (id: string) => Promise<FleetResult<ExportJob>>
  // The account's latest export, while it's kept (the dialog picks it up again)
  current: () => Promise<FleetResult<ExportJob | null>>
  cancel: (id: string) => Promise<FleetResult<ExportJob>>
  // The finished file, with the rows written per dataset
  file: (id: string) => Promise<FleetResult<DownloadedFile & { rows: ExportRows }>>
}

// Government portal → Reports (services/reviews.ts)
export interface ReportsAPI {
  // Supervisors: one page of the reports, newest first
  list: (query: ReportListQuery) => Promise<FleetResult<Page<ReportListRow>>>
  // Any government user with govt.reports.create: report a certified trip
  create: (input: ReportInput) => Promise<FleetResult<TripDetails>>
  // Supervisors: the clearance stays valid
  dismiss: (reportId: number, input: DismissInput) => Promise<FleetResult<TripDetails>>
  // Supervisors: the clearance is revoked for good
  revoke: (reportId: number, input: DecisionInput) => Promise<FleetResult<TripDetails>>
}

// The platform operators' portal (ops.amd.gov.sd)
export interface OpsAPI {
  // The platform admin's figures for today, this month or the year to date
  overview: (period: OpsPeriod) => Promise<FleetResult<OpsOverview>>
  trips: (period: OpsPeriod, level: OpsTripLevel) => Promise<FleetResult<OpsTrips>>
  reference: () => Promise<FleetResult<OpsReference>>
  // The platform admin: AMD's manifest fee and its change log. A change applies to every bill
  // generated from now on
  manifestFee: () => Promise<FleetResult<ManifestFeeView>>
  updateManifestFee: (input: ManifestFeeInput) => Promise<FleetResult<ManifestFeeView>>
  // The platform admin's monthly revenue statement, prepared by the export worker like an export
  statements: StatementsAPI
  // The developer's status page
  system: () => Promise<FleetResult<OpsSystem>>
  // The developer: the companies' support tickets
  tickets: (query: TicketListQuery) => Promise<SupportResult<Page<TicketRecord>>>
  resolveTicket: (id: number, input: ResolveTicketInput) => Promise<SupportResult<TicketRecord>>
}

// A company member's support tickets, answered by AMD's developer
export interface SupportAPI {
  // Their own, newest first
  list: () => Promise<SupportResult<TicketRecord[]>>
  // 2 in 10 minutes, 5 open at most
  send: (input: TicketInput) => Promise<SupportResult<TicketRecord>>
}

export interface StatementsAPI {
  start: (input: RevenueStatementInput) => Promise<FleetResult<ExportJob>>
  status: (id: string) => Promise<FleetResult<ExportJob>>
  current: () => Promise<FleetResult<ExportJob | null>>
  cancel: (id: string) => Promise<FleetResult<ExportJob>>
  file: (id: string) => Promise<FleetResult<DownloadedFile>>
}

// What sign-up uploads with its fields (multipart): the applicant's ID and the certificate of tax
// registration, each a PDF, JPG or PNG of up to 20 MB
export interface SignUpFiles {
  idDocument: File
  taxCertificate: File
}

export interface AuthAPI {
  // Creates a company (pending approval, with its two documents) and signs in as its admin
  signUp: (input: SignUpInput, files: SignUpFiles) => Promise<AuthResult>
  // The member saw that their company was approved
  approvalSeen: () => Promise<{ ok: boolean }>
  logIn: (input: LogInInput) => Promise<AuthResult>
  logOut: () => Promise<void>
  // The signed-in user, or null
  getSession: () => Promise<AuthUser | null>
  // The signed-in user's own name and phone
  updateProfile: (input: ProfileInput) => Promise<AuthResult>
  // Also replaces a temporary password; signs out the user's other sessions
  changePassword: (input: ChangePasswordInput) => Promise<AuthResult>
}

export interface ConfigAPI {
  // demoMode: the demo accounts list and the demo-only actions are shown
  get: () => Promise<{ ok: true; data: { demoMode: boolean } }>
}

// Public: what a manifest's QR code opens
export interface VerifyAPI {
  get: (token: string) => Promise<FleetResult<ManifestVerification>>
}

export interface AmdApi {
  config: ConfigAPI
  verify: VerifyAPI
  auth: AuthAPI
  company: CompanyAPI
  fleet: FleetAPI
  trips: TripsAPI
  templates: TemplatesAPI
  billing: BillingAPI
  documents: DocumentsAPI
  govt: GovtAPI
  ops: OpsAPI
  support: SupportAPI
}

// api.amd.gov.sd in production; set per web app in its .env (VITE_API_URL)
const API_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:3000').replace(/\/+$/, '')

// Fired when the API says the session has ended, so the app can send the user to log in again
export const SIGNED_OUT_EVENT = 'amd:signed-out'

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const form = body instanceof FormData
  const response = await fetch(`${API_URL}${path}`, {
    method,
    credentials: 'include',
    // A FormData body sets its own multipart Content-Type
    headers: body === undefined || form ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body)
  })
  if (response.status === 401 && path !== '/auth/me' && path !== '/auth/login') {
    window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
  }
  return response
}

// One JSON call with the session cookie. The API answers errors with the same { ok, error } body
// as successes, so the body is returned whatever the status.
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  return (await (await send(method, path, body)).json()) as T
}

// The file name from Content-Disposition, preferring the UTF-8 form (Arabic names)
function fileNameOf(response: Response, fallback: string): string {
  const header = response.headers.get('content-disposition') ?? ''
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header)
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1])
    } catch {
      // Fall through to the plain name
    }
  }
  return /filename="([^"]+)"/i.exec(header)?.[1] ?? fallback
}

// A file from the API, or its { ok: false, error } when it couldn't be sent
async function download(
  method: string,
  path: string,
  body?: unknown
): Promise<FleetResult<DownloadedFile & { response: Response }>> {
  const response = await send(method, path, body)
  if (!response.ok) return (await response.json()) as FleetResult<never>
  return {
    ok: true,
    data: { blob: await response.blob(), fileName: fileNameOf(response, 'file'), response }
  }
}

// A download without its response, which only the export's file reads
async function file(path: string): Promise<FleetResult<DownloadedFile>> {
  const result = await download('GET', path)
  return result.ok
    ? { ok: true, data: { blob: result.data.blob, fileName: result.data.fileName } }
    : result
}

// A multipart body from text fields and files (the empty and missing fields left out)
function formOf(values: Record<string, string | File | undefined | null>): FormData {
  const form = new FormData()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') form.set(key, value)
  }
  return form
}

// Query string from the set values; arrays and objects aren't used here
function queryString(values: object): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

const fleet: FleetAPI = {
  listVehicles: () => request('GET', '/vehicles'),
  addVehicle: (input) => request('POST', '/vehicles', input),
  updateVehicle: (id, input) => request('PUT', `/vehicles/${id}`, input),
  deleteVehicle: (id) => request('DELETE', `/vehicles/${id}`),
  listDrivers: () => request('GET', '/drivers'),
  addDriver: (input) => request('POST', '/drivers', input),
  updateDriver: (id, input) => request('PUT', `/drivers/${id}`, input),
  deleteDriver: (id) => request('DELETE', `/drivers/${id}`)
}

const trips: TripsAPI = {
  getReferenceData: () => request('GET', '/trips/reference'),
  list: (query) => request('GET', `/trips${queryString(query)}`),
  suggestions: () => request('GET', '/trips/suggestions'),
  create: (input) => request('POST', '/trips', input),
  update: (id, input) => request('PUT', `/trips/${id}`, input),
  delete: (id) => request('DELETE', `/trips/${id}`)
}

const templates: TemplatesAPI = {
  list: () => request('GET', '/templates'),
  create: (input) => request('POST', '/templates', input),
  update: (id, input) => request('PUT', `/templates/${id}`, input),
  delete: (id) => request('DELETE', `/templates/${id}`)
}

const billing: BillingAPI = {
  getTrip: (id) => request('GET', `/trips/${id}`),
  generate: (id) => request('POST', `/trips/${id}/bill`),
  refresh: (id) => request('POST', `/trips/${id}/refresh`),
  simulatePayment: (id) => request('POST', `/trips/${id}/simulate-payment`)
}

const documents: DocumentsAPI = {
  upload: (docType, file) => {
    const form = new FormData()
    form.set('docType', docType)
    form.set('file', file)
    return request('POST', '/documents', form)
  },
  file: (id) => file(`/documents/${id}/file`)
}

const auth: AuthAPI = {
  signUp: (input, files) => request('POST', '/auth/signup', formOf({ ...input, ...files })),
  approvalSeen: () => request('POST', '/auth/approval-seen'),
  logIn: (input) => request('POST', '/auth/login', input),
  logOut: async () => {
    await request('POST', '/auth/logout')
  },
  getSession: async () => {
    const result = await request<AuthResult>('GET', '/auth/me')
    return result.ok ? result.user : null
  },
  updateProfile: (input) => request('PATCH', '/auth/profile', input),
  changePassword: (input) => request('POST', '/auth/change-password', input)
}

const membersAt = (base: string): MembersAPI => ({
  list: () => request('GET', base),
  roles: () => request('GET', `${base}/roles`),
  create: (input) => request('POST', base, input),
  disable: (id) => request('POST', `${base}/${id}/disable`),
  enable: (id) => request('POST', `${base}/${id}/enable`),
  resetPassword: (id) => request('POST', `${base}/${id}/reset-password`),
  changeRole: (id, input) => request('PUT', `${base}/${id}/role`, input)
})

const company: CompanyAPI = {
  update: (input) => request('PUT', '/company', input),
  verification: () => request('GET', '/company/verification'),
  submitVerification: (fields, files) =>
    request('POST', '/company/verification', formOf({ ...fields, ...files })),
  branches: () => request('GET', '/branches'),
  addBranch: (input) => request('POST', '/branches', input),
  updateBranch: (id, input) => request('PUT', `/branches/${id}`, input),
  roles: () => request('GET', '/roles'),
  addRole: (input) => request('POST', '/roles', input),
  updateRole: (id, input) => request('PUT', `/roles/${id}`, input),
  deleteRole: (id) => request('DELETE', `/roles/${id}`),
  members: membersAt('/members')
}

const govt: GovtAPI = {
  users: membersAt('/govt/users'),
  checkpoint: {
    byToken: (token) => request('GET', `/govt/checkpoint/token/${encodeURIComponent(token)}`),
    byNumber: (number) =>
      request('GET', `/govt/checkpoint/number/${encodeURIComponent(number.trim())}`)
  },
  companyReviews: {
    list: (query) => request('GET', `/govt/company-reviews${queryString(query)}`),
    get: (id) => request('GET', `/govt/company-reviews/${id}`),
    documentFile: (id) => file(`/govt/company-reviews/documents/${id}/file`),
    approve: (id, input) => request('POST', `/govt/company-reviews/${id}/approve`, input),
    decline: (id, input) => request('POST', `/govt/company-reviews/${id}/decline`, input)
  },
  getReferenceData: () => request('GET', '/govt/reference'),
  dashboard: (filters, view) => request('POST', '/govt/dashboard', { filters, view }),
  dashboardHistory: (filters, view) =>
    request('POST', '/govt/dashboard/history', { filters, view }),
  dashboardToday: (filters, view) => request('POST', '/govt/dashboard/today', { filters, view }),
  listCompanies: () => request('GET', '/govt/companies'),
  search: (input) => request('GET', `/govt/search${queryString(input)}`),
  activity: {
    trips: (query) => request('GET', `/govt/activity/trips${queryString(query)}`),
    bills: (query) => request('GET', `/govt/activity/bills${queryString(query)}`)
  },
  getTrip: (id) => request('GET', `/govt/trips/${id}`),
  documentFile: (id) => file(`/govt/documents/${id}/file`),
  exports: {
    start: (input) => request('POST', '/govt/exports', input),
    status: (id) => request('GET', `/govt/exports/${id}`),
    current: () => request('GET', '/govt/exports/current'),
    cancel: (id) => request('DELETE', `/govt/exports/${id}`),
    file: async (id) => {
      const result = await download('GET', `/govt/exports/${id}/file`)
      if (!result.ok) return result
      const { blob, fileName, response } = result.data
      let rows: ExportRows = {}
      try {
        rows = JSON.parse(response.headers.get('x-export-rows') ?? '{}') as ExportRows
      } catch {
        // The counts are only for the dialog's summary
      }
      return { ok: true, data: { blob, fileName, rows } }
    }
  },
  settings: () => request('GET', '/govt/settings'),
  updateSettings: (input) => request('PUT', '/govt/settings', input),
  charges: () => request('GET', '/govt/charges'),
  addCharge: (input) => request('POST', '/govt/charges', input),
  updateCharge: (id, input) => request('PUT', `/govt/charges/${id}`, input),
  pricing: () => request('GET', '/govt/pricing'),
  updatePricingRate: (code, input) => request('PUT', `/govt/pricing/${code}`, input),
  regenerateDemoData: () => request('POST', '/govt/demo/regenerate'),
  reports: {
    list: (query) => request('GET', `/govt/reports${queryString(query)}`),
    create: (input) => request('POST', '/govt/reports', input),
    dismiss: (id, input) => request('POST', `/govt/reports/${id}/dismiss`, input),
    revoke: (id, input) => request('POST', `/govt/reports/${id}/revoke`, input)
  },
  cancelTrip: (id, input) => request('POST', `/govt/trips/${id}/cancel`, input)
}

const ops: OpsAPI = {
  overview: (period) => request('GET', `/ops/overview${queryString({ period })}`),
  trips: (period, level) => request('GET', `/ops/trips${queryString({ period, level })}`),
  reference: () => request('GET', '/ops/reference'),
  manifestFee: () => request('GET', '/ops/manifest-fee'),
  updateManifestFee: (input) => request('PUT', '/ops/manifest-fee', input),
  statements: {
    start: (input) => request('POST', '/ops/statements', input),
    status: (id) => request('GET', `/ops/statements/${id}`),
    current: () => request('GET', '/ops/statements/current'),
    cancel: (id) => request('DELETE', `/ops/statements/${id}`),
    file: (id) => file(`/ops/statements/${id}/file`)
  },
  system: () => request('GET', '/ops/system'),
  tickets: (query) => request('GET', `/ops/tickets${queryString(query)}`),
  resolveTicket: (id, input) => request('POST', `/ops/tickets/${id}/resolve`, input)
}

const support: SupportAPI = {
  list: () => request('GET', '/support/tickets'),
  send: (input) => request('POST', '/support/tickets', input)
}

const config: ConfigAPI = {
  get: () => request('GET', '/config')
}

const verify: VerifyAPI = {
  get: (token) => request('GET', `/verify/${encodeURIComponent(token)}`)
}

export const api: AmdApi = {
  config,
  verify,
  auth,
  company,
  fleet,
  trips,
  templates,
  billing,
  documents,
  govt,
  ops,
  support
}
