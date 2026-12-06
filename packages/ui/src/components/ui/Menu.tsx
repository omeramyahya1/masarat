import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { EllipsisVertical } from 'lucide-react'
import { POPOVER_CLASS, placeNear } from '../../lib/popover'

export interface MenuItem {
  label: ReactNode
  onSelect: () => void
  disabled?: boolean
}

interface MenuProps {
  // Accessible name of the button
  label: string
  items: MenuItem[]
  // Visible button content; the default is a "⋯" icon button
  trigger?: ReactNode
}

// Button with a small popover menu; closes on outside click, Escape, scrolling or selection.
// The menu is a popover, drawn in the top layer, so a table that scrolls (overflow) or a short
// card never cuts it off.
function Menu({ label, items, trigger }: MenuProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLUListElement>(null)
  const menuId = useId()

  useLayoutEffect(() => {
    const menu = menuRef.current
    const button = buttonRef.current
    if (!open || !menu || !button) return
    menu.showPopover?.()
    placeNear(menu, button)
    return () => {
      if (menu.matches?.(':popover-open')) menu.hidePopover()
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = (): void => setOpen(false)
    const onPointerDown = (e: PointerEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) close()
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    // A fixed menu would stay put while its button moves away
    const onScroll = (e: Event): void => {
      if (!menuRef.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    return (): void => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        className={trigger ? 'btn btn-secondary btn-sm' : 'icon-btn'}
        aria-label={trigger ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {trigger ?? <EllipsisVertical size={18} />}
      </button>
      {open && (
        <ul
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          popover="manual"
          className={`${POPOVER_CLASS} min-w-48 overflow-x-hidden px-0 py-1 text-stone-900`}
        >
          {items.map((item, index) => (
            <li key={index} role="none">
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false)
                  item.onSelect()
                }}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default Menu
