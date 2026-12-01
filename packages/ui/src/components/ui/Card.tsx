import type { ReactNode } from 'react'

// A titled card, with an optional action on the title's line (the dashboards' building block)
export function Card({
  title,
  action,
  className = '',
  children
}: {
  title: string
  action?: ReactNode
  className?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <section className={`card flex flex-col gap-4 p-5 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-stone-800">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

export default Card
