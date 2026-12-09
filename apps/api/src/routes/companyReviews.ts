// Government portal → Company approvals: supervisors (and the admin) list the companies'
// verification reviews, open one with its documents, and approve it or decline it with a comment
// for the company (services/companyReviews.ts).
import { Hono } from 'hono'
import {
  approveCompanySchema,
  companyReviewListQuerySchema,
  declineCompanySchema
} from '@amd/shared/schemas'
import {
  companyDocumentFile,
  decideReview,
  getCompanyReview,
  listCompanyReviews
} from '../services/companyReviews'
import { fail, idParam, send, type AppEnv } from '../http/context'
import { sendFile } from '../http/files'
import { requireKind, requirePermission, requireUser } from '../http/middleware'
import { body, doc, query } from '../http/validate'

const G = 'Government company approvals'

export const companyReviewRoutes = new Hono<AppEnv>()
  .use(requireUser(), requireKind('govt'), requirePermission('govt.companies.review'))
  .get(
    '/',
    doc(G, 'The reviews, newest first (paged, by status)'),
    query(companyReviewListQuerySchema),
    async (c) => send(c, { ok: true, data: await listCompanyReviews(c.req.valid('query')) })
  )
  .get('/documents/:id/file', doc(G, 'A review’s document'), async (c) => {
    const id = idParam(c)
    return sendFile(c, id === null ? undefined : await companyDocumentFile(id))
  })
  .get('/:id', doc(G, 'A review with its documents and the company’s other reviews'), async (c) => {
    const id = idParam(c)
    if (id === null) return fail(c, 'review_not_found')
    return send(c, await getCompanyReview(id))
  })
  .post(
    '/:id/approve',
    doc(G, 'Approve the company: it can bill from now on'),
    body(approveCompanySchema),
    async (c) => {
      const id = idParam(c)
      if (id === null) return fail(c, 'review_not_found')
      const { comment } = c.req.valid('json')
      return send(c, await decideReview(id, c.get('user')!.id, 'approved', comment))
    }
  )
  .post(
    '/:id/decline',
    doc(G, 'Decline the company, with a comment it reads'),
    body(declineCompanySchema),
    async (c) => {
      const id = idParam(c)
      if (id === null) return fail(c, 'review_not_found')
      const { comment } = c.req.valid('json')
      return send(c, await decideReview(id, c.get('user')!.id, 'declined', comment))
    }
  )
