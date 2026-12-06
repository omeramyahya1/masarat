import { useCallback, useEffect, useRef, useState } from 'react'

// After a failed submit, the first field that needs fixing is brought into view and focused, so
// the user sees what's wrong where they are, not only in a banner at the top of a long form.
// Without such a field (an error from the server), the form's alert is brought into view.
//
// const { ref, reveal } = useRevealErrors<HTMLFormElement>()
// <form ref={ref} …>; call reveal() once the errors are set (it runs after they're drawn)
export function useRevealErrors<T extends HTMLElement = HTMLFormElement>(): {
  ref: React.RefObject<T | null>
  reveal: () => void
} {
  const ref = useRef<T>(null)
  const [request, setRequest] = useState(0)

  useEffect(() => {
    const root = ref.current
    if (request === 0 || !root) return
    const field = root.querySelector<HTMLElement>('[aria-invalid="true"]')
    const target = field ?? root.querySelector<HTMLElement>('[role="alert"]')
    if (!target) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    field?.focus({ preventScroll: true })
  }, [request])

  const reveal = useCallback(() => setRequest((n) => n + 1), [])
  return { ref, reveal }
}

// True when a form's values differ from the ones it was loaded with, so "Save" only works once
// something changed. Values are compared as JSON (plain strings, numbers, booleans, arrays).
export function isDirty<T>(initial: T, current: T): boolean {
  return JSON.stringify(initial) !== JSON.stringify(current)
}

// Which field an error code points at, for forms whose checks answer one code at a time (most
// of them: the API's error, or the first client check that fails). With `missing_fields`, every
// required field left empty is marked.
//
// const fieldError = fieldErrorsOf(error && t(`auth.errors.${error}`), error, {
//   invalid_phone: 'phone', username_taken: 'username'
// }, { required: ['fullName', 'phone'], empty: (f) => !form[f].trim(), text: t('common.required') })
// <TextField error={fieldError('phone')} …/>
export function fieldErrorsOf<K extends string>(
  message: string | null | false | undefined,
  code: string | null | undefined,
  fieldsOf: Partial<Record<string, K | readonly K[]>>,
  missing?: { required: readonly K[]; empty: (field: K) => boolean; text: string }
): (field: K) => string | null {
  if (!code || !message) return () => null
  if (code === 'missing_fields' && missing) {
    return (field) =>
      missing.required.includes(field) && missing.empty(field) ? missing.text : null
  }
  const target = fieldsOf[code]
  const marked: readonly K[] =
    target === undefined
      ? []
      : typeof target === 'string'
        ? [target as K]
        : (target as readonly K[])
  return (field) => (marked.includes(field) ? message : null)
}
