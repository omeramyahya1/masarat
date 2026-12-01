// The platform operators' portal (ops.masarat.com): Masarat's own side, apart from the government.
// Its two accounts are the platform admin (ops_admin) and the developer (ops_dev); each route
// needs its permission (packages/shared/src/permissions.ts).
import { Hono } from 'hono'
import { manifestFeeSchema } from '@masarat/shared/schemas'
import { manifestFeeView, updateManifestFee } from '../services/opsFee'
import { send, type AppEnv } from '../http/context'
import { requireKind, requirePermission, requireUser } from '../http/middleware'
import { body, doc } from '../http/validate'

const O = 'Ops'

export const opsRoutes = new Hono<AppEnv>()
  .use(requireUser(), requireKind('ops'))
  // The manifest fee: only the platform admin sets it; each change is logged under them
  .get(
    '/manifest-fee',
    doc(O, 'The manifest fee and its changes'),
    requirePermission('ops.fee'),
    async (c) => send(c, { ok: true, data: await manifestFeeView() })
  )
  .put(
    '/manifest-fee',
    doc(O, 'Change the manifest fee'),
    requirePermission('ops.fee'),
    body(manifestFeeSchema),
    async (c) => send(c, await updateManifestFee(c.get('user')!.id, c.req.valid('json')))
  )
