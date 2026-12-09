import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, LogIn } from 'lucide-react'
import type { AuthUser } from '@amd/shared/auth'
import type { TripDetails } from '@amd/shared/billing'
import type { FleetErrorCode, TripReferenceData } from '@amd/shared/fleet'
import { api } from '@amd/api-client'
import { FormAlert } from '@amd/ui/components/form/fields'
import OnlineDocuments from '@amd/ui/components/trips/OnlineDocuments'
import { loginUrl } from '@amd/ui/lib/urls'

type State =
  | { status: 'checking' }
  // Not signed in, or signed in without the permission: a link to sign in as an officer
  | { status: 'public'; signedIn: boolean }
  | { status: 'loading' }
  | { status: 'ready'; details: TripDetails; reference: TripReferenceData }
  | { status: 'error'; error: FleetErrorCode }

// Below the public verdict: for a signed-in checkpoint officer, the receipt and the full manifest
// online (the driver, the cargo or the passengers); for anyone else, a quiet way to sign in as one.
// Never redirects: the page stays usable signed out.
function OfficerDocuments({ token }: { token: string }): React.JSX.Element | null {
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ status: 'checking' })

  useEffect(() => {
    let cancelled = false
    const load = async (user: AuthUser | null): Promise<void> => {
      // An earlier page's answer arriving late changes nothing
      if (cancelled) return
      if (!user || user.kind !== 'govt' || !user.permissions.includes('govt.checkpoint')) {
        if (!cancelled) setState({ status: 'public', signedIn: user !== null })
        return
      }
      setState({ status: 'loading' })
      const [details, reference] = await Promise.all([
        api.govt.checkpoint.byToken(token),
        api.govt.getReferenceData()
      ])
      if (cancelled) return
      if (!details.ok) return setState({ status: 'error', error: details.error })
      if (!reference.ok) return setState({ status: 'error', error: reference.error })
      setState({ status: 'ready', details: details.data, reference: reference.data })
    }
    api.auth
      .getSession()
      .then(load)
      .catch(() => !cancelled && setState({ status: 'public', signedIn: false }))
    return () => {
      cancelled = true
    }
  }, [token])

  if (state.status === 'checking') return null
  if (state.status === 'public') {
    // Someone signed in with another account doesn't need the officer's sign-in link
    if (state.signedIn) return null
    return (
      <p className="pb-10 text-center text-sm text-stone-500">
        <a className="link inline-flex items-center gap-1.5" href={loginUrl(window.location.href)}>
          <LogIn size={14} className="rtl:-scale-x-100" />
          {t('site.verify.officerSignIn')}
        </a>
      </p>
    )
  }
  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 pb-10 sm:px-6">
      <h2 className="text-center text-lg font-semibold text-stone-900">
        {t('site.verify.officerTitle')}
      </h2>
      {state.status === 'loading' ? (
        <div className="flex justify-center py-10 text-stone-400">
          <LoaderCircle className="animate-spin" />
        </div>
      ) : state.status === 'error' ? (
        <FormAlert message={t(`fleet.errors.${state.error}`)} />
      ) : (
        <>
          {state.details.trip.driverName && (
            <p className="text-center text-sm text-stone-600">
              {t('site.verify.driver')}: <bdi>{state.details.trip.driverName}</bdi>
            </p>
          )}
          <OnlineDocuments details={state.details} reference={state.reference} />
        </>
      )}
    </section>
  )
}

export default OfficerDocuments
