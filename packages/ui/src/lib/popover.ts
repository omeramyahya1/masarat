// Popovers (menus, the date picker's calendar) sit in the top layer with position: fixed, so a
// table that scrolls or a short card never cuts them off. They're placed next to the element
// that opened them.

// Space kept between the popover and its anchor, and between the popover and the window's edges
const GAP = 4
const MARGIN = 8

// Under the anchor, its end edge on the anchor's (left in Arabic), or above it when there's no
// room below. In a window too short for it on either side, it takes the taller side and scrolls
// inside, so every item stays reachable.
export function placeNear(popover: HTMLElement, anchor: HTMLElement): void {
  popover.style.maxHeight = ''
  popover.style.overflowY = ''
  const rect = anchor.getBoundingClientRect()
  const { width, height } = popover.getBoundingClientRect()
  const rtl = getComputedStyle(anchor).direction === 'rtl'
  const left = rtl ? rect.left : rect.right - width
  const below = rect.bottom + GAP
  const roomBelow = window.innerHeight - MARGIN - below
  const roomAbove = rect.top - GAP - MARGIN
  let top: number
  if (height <= roomBelow) top = below
  else if (height <= roomAbove) top = rect.top - GAP - height
  else {
    const room = Math.max(roomBelow, roomAbove)
    popover.style.maxHeight = `${Math.max(room, 0)}px`
    popover.style.overflowY = 'auto'
    top = roomBelow >= roomAbove ? below : MARGIN
  }
  popover.style.left = `${Math.min(Math.max(left, MARGIN), window.innerWidth - width - MARGIN)}px`
  popover.style.top = `${top}px`
}

// The classes that undo the browser's centred popover box
export const POPOVER_CLASS = 'card fixed inset-auto m-0 shadow-lg'
