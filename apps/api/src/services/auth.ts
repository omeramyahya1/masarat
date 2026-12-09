// Accounts: logging in (with a rate limit), company sign-up, one's own profile and changing a
// password. Sessions themselves live in services/sessions.ts.
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'crypto'
import { promisify } from 'util'
import { and, count, eq, gte, ne } from 'drizzle-orm'
import { getDb, isUniqueViolation, loginAttempts, users, type User } from '../db'
import {
  PASSWORD_MIN_LENGTH,
  USERNAME_PATTERN,
  type AuthResult,
  type AuthErrorCode,
  type AuthUser,
  type ChangePasswordInput,
  type LogInInput,
  type ProfileInput,
  type SignUpInput
} from '@amd/shared/auth'
import type { CompanyDocumentType } from '@amd/shared/companyReview'
import { normalizeSudanPhone } from '@amd/shared/phone'
import { accountOf } from './access'
import { checkCarrierDetails, createCompany } from './companies'
import {
  checkVerificationFields,
  insertReview,
  isTinConflict,
  storeCompanyFiles,
  tinTaken,
  type UploadedFile
} from './companyReviews'
import { removeStoredObjects } from './documents'
import {
  createSession,
  createSessionIfCurrent,
  deleteUserSessions,
  type ClientInfo
} from './sessions'

// Argon2id with Bun's defaults (OWASP's first choice for password storage)
export const hashPassword = (password: string): Promise<string> =>
  Bun.password.hash(password, { algorithm: 'argon2id' })

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keyLength: number
) => Promise<Buffer>

// Hashes from before Argon2id ("scrypt$<salt hex>$<hash hex>"); rehashed on the next login
async function verifyScrypt(password: string, stored: string): Promise<boolean> {
  const [, saltHex, hashHex] = stored.split('$')
  if (!saltHex || !hashHex) return false
  const expected = Buffer.from(hashHex, 'hex')
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length)
  return timingSafeEqual(actual, expected)
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (stored.startsWith('scrypt$')) return verifyScrypt(password, stored)
  try {
    return await Bun.password.verify(password, stored)
  } catch {
    return false
  }
}

// Checked against when the username doesn't exist, so the answer takes as long either way
const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'))

// Input comes from the browser, so treat every field as untrusted
const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const asPassword = (value: unknown): string => (typeof value === 'string' ? value : '')

// Every account has its own Sudanese mobile number: null when the input isn't one
export const accountPhone = (value: unknown): string | null =>
  normalizeSudanPhone(typeof value === 'string' ? value : '')

// Whether another account already has this number (the unique index still decides on a race)
export async function phoneTaken(phone: string, exceptUserId?: number): Promise<boolean> {
  const condition = and(
    eq(users.phone, phone),
    exceptUserId === undefined ? undefined : ne(users.id, exceptUserId)
  )
  const [taken] = await getDb().select({ id: users.id }).from(users).where(condition).limit(1)
  return Boolean(taken)
}

export const isPhoneConflict = (error: unknown): boolean =>
  isUniqueViolation(error, 'users_phone_unique')

// A signed-in user and the token for their session cookie
export type LoginResult =
  { ok: true; user: AuthUser; token: string } | { ok: false; error: AuthErrorCode }

// Password guessing: after this many failures in the window, logins for that username (or from
// that IP) are refused until the window has passed
export const RATE_WINDOW_MS = 15 * 60 * 1000
export const MAX_FAILURES_PER_USERNAME = 5
export const MAX_FAILURES_PER_IP = 20

async function failuresSince(
  column: typeof loginAttempts.username | typeof loginAttempts.ip,
  value: string,
  since: Date
): Promise<number> {
  const [row] = await getDb()
    .select({ value: count() })
    .from(loginAttempts)
    .where(and(eq(column, value), eq(loginAttempts.succeeded, false), gte(loginAttempts.at, since)))
  return row?.value ?? 0
}

async function isRateLimited(username: string, ip: string | null, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - RATE_WINDOW_MS)
  if ((await failuresSince(loginAttempts.username, username, since)) >= MAX_FAILURES_PER_USERNAME) {
    return true
  }
  return ip !== null && (await failuresSince(loginAttempts.ip, ip, since)) >= MAX_FAILURES_PER_IP
}

export async function logIn(
  input: LogInInput,
  client: ClientInfo,
  now = new Date()
): Promise<LoginResult> {
  const username = asText(input?.username).toLowerCase()
  const password = asPassword(input?.password)
  if (!username || !password) return { ok: false, error: 'missing_fields' }
  if (await isRateLimited(username, client.ip, now))
    return { ok: false, error: 'too_many_attempts' }

  const db = getDb()
  const [found] = await db.select().from(users).where(eq(users.username, username)).limit(1)
  const valid = await verifyPassword(password, found?.passwordHash ?? DUMMY_HASH)
  await db.insert(loginAttempts).values({ username, ip: client.ip, succeeded: valid, at: now })
  if (!found || !valid) return { ok: false, error: 'invalid_credentials' }
  // Only reported after the password checks out, so it doesn't reveal which usernames exist
  if (found.disabledAt !== null) return { ok: false, error: 'account_disabled' }

  let passwordHash = found.passwordHash
  if (passwordHash.startsWith('scrypt$')) {
    const rehashed = await hashPassword(password)
    const saved = await db
      .update(users)
      .set({ passwordHash: rehashed })
      .where(and(eq(users.id, found.id), eq(users.passwordHash, found.passwordHash)))
      .returning({ id: users.id })
    if (saved.length > 0) passwordHash = rehashed
    else {
      // Changed meanwhile: by another login of the same password rehashing it (still valid), or by
      // a reset (refused below)
      const [current] = await db
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, found.id))
      if (!current || !(await verifyPassword(password, current.passwordHash))) {
        return { ok: false, error: 'invalid_credentials' }
      }
      passwordHash = current.passwordHash
    }
  }
  // Only while the password just checked is still the account's: a reset that lands meanwhile wins
  const token = await createSessionIfCurrent(found.id, passwordHash, client, now)
  if (!token) return { ok: false, error: 'invalid_credentials' }
  return { ok: true, user: await accountOf(found), token }
}

// Thrown inside a transaction to undo it and answer with an error
class Refused extends Error {
  constructor(readonly code: 'username_taken' | 'phone_taken') {
    super(code)
  }
}

// Creates a transport company with its built-in roles, and its first member as the company admin,
// with the company's first review: its TIN, the applicant's ID number and the two documents
// (services/companyReviews.ts). The company is pending until a supervisor approves it. Government
// accounts are created by a government admin.
export async function signUp(
  input: SignUpInput,
  files: Record<CompanyDocumentType, UploadedFile>,
  client: ClientInfo
): Promise<LoginResult> {
  const fullName = asText(input?.fullName)
  const username = asText(input?.username).toLowerCase()
  const password = asPassword(input?.password)
  const companyName = asText(input?.companyName)

  if (!fullName || !username || !password || !companyName || !asText(input?.phone)) {
    return { ok: false, error: 'missing_fields' }
  }
  if (!USERNAME_PATTERN.test(username)) return { ok: false, error: 'invalid_username' }
  if (password.length < PASSWORD_MIN_LENGTH) return { ok: false, error: 'weak_password' }
  const phone = accountPhone(input.phone)
  if (!phone) return { ok: false, error: 'invalid_phone' }
  const address = asText(input.address)
  const carrierError = checkCarrierDetails(address, asText(input.tin))
  if (carrierError) return { ok: false, error: carrierError }
  const verification = checkVerificationFields(input)
  if (!verification.ok) return verification
  const { tin, idType, idNumber } = verification.data
  if (await phoneTaken(phone)) return { ok: false, error: 'phone_taken' }
  if (await tinTaken(tin)) return { ok: false, error: 'tin_taken' }

  const passwordHash = await hashPassword(password)
  // The files last: nothing is stored for a sign-up refused above
  const stored = await storeCompanyFiles(files)
  if (!stored.ok) return stored
  let created: User
  try {
    created = await getDb().transaction(async (tx) => {
      const { company, adminRoleId } = await createCompany(tx, {
        name: companyName,
        address: address || null,
        tin
      })
      const [user] = await tx
        .insert(users)
        .values({
          kind: 'company',
          fullName,
          username,
          passwordHash,
          phone,
          companyId: company.id,
          roleId: adminRoleId
        })
        // The unique index decides, so two sign-ups with one username can't both succeed
        .onConflictDoNothing({ target: users.username })
        .returning()
      if (!user) throw new Refused('username_taken')
      await insertReview(tx, {
        companyId: company.id,
        submittedBy: user.id,
        tin,
        idType,
        idNumber,
        files: stored.data
      })
      return user
    })
  } catch (error) {
    await removeStoredObjects(stored.data.map((f) => f.storedName))
    if (error instanceof Refused) return { ok: false, error: error.code }
    if (isPhoneConflict(error)) return { ok: false, error: 'phone_taken' }
    if (isTinConflict(error)) return { ok: false, error: 'tin_taken' }
    throw error
  }
  const token = await createSession(created.id, client)
  return { ok: true, user: await accountOf(created), token }
}

// Anyone's own name and phone
export async function updateProfile(userId: number, input: ProfileInput): Promise<AuthResult> {
  const fullName = asText(input?.fullName)
  if (!fullName || !asText(input?.phone)) return { ok: false, error: 'missing_fields' }
  const phone = accountPhone(input.phone)
  if (!phone) return { ok: false, error: 'invalid_phone' }
  if (await phoneTaken(phone, userId)) return { ok: false, error: 'phone_taken' }

  let updated: User | undefined
  try {
    ;[updated] = await getDb()
      .update(users)
      .set({ fullName, phone })
      .where(eq(users.id, userId))
      .returning()
  } catch (error) {
    if (isPhoneConflict(error)) return { ok: false, error: 'phone_taken' }
    throw error
  }
  if (!updated) return { ok: false, error: 'not_signed_in' }
  return { ok: true, user: await accountOf(updated) }
}

// Replaces the user's password (also a temporary one) and signs out their other sessions
export async function changePassword(
  userId: number,
  input: ChangePasswordInput,
  currentToken: string
): Promise<AuthResult> {
  const currentPassword = asPassword(input?.currentPassword)
  const newPassword = asPassword(input?.newPassword)
  if (!currentPassword || !newPassword) return { ok: false, error: 'missing_fields' }
  if (newPassword.length < PASSWORD_MIN_LENGTH) return { ok: false, error: 'weak_password' }
  if (newPassword === currentPassword) return { ok: false, error: 'same_password' }

  const db = getDb()
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
  if (!user) return { ok: false, error: 'not_signed_in' }
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    return { ok: false, error: 'wrong_password' }
  }
  const [updated] = await db
    .update(users)
    .set({ passwordHash: await hashPassword(newPassword), mustChangePassword: false })
    .where(eq(users.id, userId))
    .returning()
  await deleteUserSessions(userId, currentToken)
  return { ok: true, user: await accountOf(updated) }
}
