// Logging in and out, company sign-up, the signed-in user, one's own profile and changing a
// password
import { Hono } from 'hono'
import { z } from 'zod'
import { changePasswordSchema, logInSchema, profileSchema, signUpSchema } from '@amd/shared/schemas'
import { changePassword, logIn, signUp, updateProfile } from '../services/auth'
import { markApprovalSeen } from '../services/companyReviews'
import { deleteSession } from '../services/sessions'
import { clientInfo, send, type AppEnv } from '../http/context'
import { clearSessionCookie, setSessionCookie } from '../http/cookie'
import { requireUser } from '../http/middleware'
import { body, doc, form } from '../http/validate'

const TAG = 'Auth'

// Sign-up is a multipart form: its fields, the applicant's ID and the tax registration certificate
const signUpFormSchema = signUpSchema.extend({
  idDocument: z.instanceof(File),
  taxCertificate: z.instanceof(File)
})

const bytesOf = async (file: File): Promise<{ name: string; bytes: Uint8Array }> => ({
  name: file.name,
  bytes: new Uint8Array(await file.arrayBuffer())
})

export const authRoutes = new Hono<AppEnv>()
  .post('/login', doc(TAG, 'Log in'), body(logInSchema), async (c) => {
    const result = await logIn(c.req.valid('json'), clientInfo(c))
    if (!result.ok) return send(c, result)
    // A session the browser already had (another account) is replaced
    await deleteSession(c.get('token'))
    setSessionCookie(c, result.token)
    return send(c, { ok: true, user: result.user })
  })
  .post(
    '/signup',
    doc(TAG, 'Sign up a transport company (multipart, with its two documents)'),
    form(signUpFormSchema, 'missing_fields'),
    async (c) => {
      const { idDocument, taxCertificate, ...input } = c.req.valid('form')
      const files = {
        owner_id: await bytesOf(idDocument),
        tax_certificate: await bytesOf(taxCertificate)
      }
      const result = await signUp(input, files, clientInfo(c))
      if (!result.ok) return send(c, result)
      await deleteSession(c.get('token'))
      setSessionCookie(c, result.token)
      return send(c, { ok: true, user: result.user })
    }
  )
  .post('/logout', doc(TAG, 'Log out'), async (c) => {
    await deleteSession(c.get('token'))
    clearSessionCookie(c)
    return send(c, { ok: true })
  })
  .get('/me', doc(TAG, 'The signed-in account'), requireUser({ duringPasswordChange: true }), (c) =>
    send(c, { ok: true, user: c.get('user')! })
  )
  .post(
    '/change-password',
    doc(TAG, 'Change one’s own password'),
    requireUser({ duringPasswordChange: true }),
    body(changePasswordSchema),
    async (c) =>
      send(c, await changePassword(c.get('user')!.id, c.req.valid('json'), c.get('token')))
  )
  // The member saw that their company was approved: the portal doesn't say it again
  .post('/approval-seen', doc(TAG, 'The company’s approval was seen'), requireUser(), async (c) => {
    await markApprovalSeen(c.get('user')!.id)
    return send(c, { ok: true })
  })
  .patch(
    '/profile',
    doc(TAG, 'Update one’s own name and phone'),
    requireUser(),
    body(profileSchema),
    async (c) => send(c, await updateProfile(c.get('user')!.id, c.req.valid('json')))
  )
