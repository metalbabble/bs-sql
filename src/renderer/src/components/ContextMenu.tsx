import { useEffect, useRef } from 'react'

export interface MenuItem {
  label: string
  onClick?: () => void
  separator?: boolean
  danger?: boolean
}

export interface MenuState {
  x: number
  y: number
  items: MenuItem[]
}

export default function ContextMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: Event): void => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return
      onClose()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', onClose)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('keydown', key)
    }
  }, [onClose])
  // Keep the menu on screen.
  const top = Math.min(menu.y, window.innerHeight - menu.items.length * 26 - 12)
  const left = Math.min(menu.x, window.innerWidth - 230)
  return (
    <div className="context-menu" ref={ref} style={{ top, left }}>
      {menu.items.map((it, i) =>
        it.separator ? (
          <div key={i} className="menu-sep" />
        ) : (
          <div
            key={i}
            className={'menu-item' + (it.danger ? ' danger' : '')}
            onClick={() => {
              onClose()
              it.onClick?.()
            }}
          >
            {it.label}
          </div>
        )
      )}
    </div>
  )
}
