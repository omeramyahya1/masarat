import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { EllipsisVertical } from 'lucide-react'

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

// Space kept between the menu and the button, and between the menu and the window's edges
const GAP = 4
const MARGIN = 8

// Places the open menu next to its button: under it, its end edge on the button's (left in
// Arabic), or above it when there's no room below
function place(menu: HTMLElement, button: HTMLElement): void {
  const anchor = button.getBoundingClientRect()
  const { width, height } = menu.getBoundingClientRect()
  const rtl = getComputedStyle(button).direction === 'rtl'
  const left = rtl ? anchor.left : anchor.right - width
  const below = anchor.bottom + GAP
  const above = anchor.top - GAP - height
  const top = below + height > window.innerHeight - MARGIN && above >= MARGIN ? above : below
  menu.style.left = `${Math.min(Math.max(left, MARGIN), window.innerWidth - width - MARGIN)}px`
  menu.style.top = `${top}px`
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
    place(menu, button)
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
          className="card fixed inset-auto m-0 min-w-48 overflow-hidden px-0 py-1 text-stone-900 shadow-lg"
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
