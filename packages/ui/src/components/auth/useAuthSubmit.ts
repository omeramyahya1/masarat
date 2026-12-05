import { useState } from 'react'
import type { AuthResult, AuthUser } from '@masarat/shared/auth'
import type { AuthFormError } from './fields'

interface AuthSubmit {
  error: AuthFormError | null
  pending: boolean
  setError: (error: AuthFormError | null) => void
  submit: (request: () => Promise<AuthResult>) => Promise<void>
}

// Shared pending/error handling for the login and sign-up forms. onError runs when an answer is
// an error (to bring the field it points at into view, useRevealErrors).
export function useAuthSubmit(
  onAuthenticated: (user: AuthUser) => void,
  onError?: () => void
): AuthSubmit {
  const [error, setError] = useState<AuthFormError | null>(null)
  const [pending, setPending] = useState(false)

  const submit = async (request: () => Promise<AuthResult>): Promise<void> => {
    setError(null)
    setPending(true)
    try {
      const result = await request()
      if (result.ok) onAuthenticated(result.user)
      else {
        setError(result.error)
        onError?.()
      }
    } catch {
      setError('unknown')
      onError?.()
    } finally {
      setPending(false)
    }
  }

  return { error, pending, setError, submit }
}
