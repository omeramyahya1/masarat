// Popovers (menus, the date picker's calendar) sit in the top layer with position: fixed, so a
// table that scrolls or a short card never cuts them off. They're placed next to the element
// that opened them.

// Space kept between the popover and its anchor, and between the popover and the window's edges
const GAP = 4
const MARGIN = 8

// Under the anchor, its end edge on the anchor's (left in Arabic), or above it when there's no
// room below
export function placeNear(popover: HTMLElement, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect()
  const { width, height } = popover.getBoundingClientRect()
  const rtl = getComputedStyle(anchor).direction === 'rtl'
  const left = rtl ? rect.left : rect.right - width
  const below = rect.bottom + GAP
  const above = rect.top - GAP - height
  const top = below + height > window.innerHeight - MARGIN && above >= MARGIN ? above : below
  popover.style.left = `${Math.min(Math.max(left, MARGIN), window.innerWidth - width - MARGIN)}px`
  popover.style.top = `${top}px`
}

// The classes that undo the browser's centred popover box
export const POPOVER_CLASS = 'card fixed inset-auto m-0 shadow-lg'
