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
