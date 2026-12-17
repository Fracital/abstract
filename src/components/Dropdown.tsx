import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import './Dropdown.css'

export type DropdownOption<T extends string> = {
  value: T
  label: string
}

function placeFloatingMenu(trigger: HTMLButtonElement, menu: HTMLDivElement) {
  const rect = trigger.getBoundingClientRect()
  const { clientWidth, clientHeight } = document.documentElement
  const edge = 12
  const gap = 8
  const above = rect.top - gap - edge
  const below = clientHeight - rect.bottom - gap - edge
  const opensUp = below < menu.scrollHeight && above > below
  const width = Math.min(Math.max(rect.width, 218), clientWidth - edge * 2)

  menu.dataset.side = opensUp ? 'top' : 'bottom'
  menu.style.width = `${width}px`
  menu.style.left = `${Math.max(edge, Math.min(rect.left, clientWidth - width - edge))}px`
  menu.style.top = opensUp ? 'auto' : `${rect.bottom + gap}px`
  menu.style.bottom = opensUp ? `${clientHeight - rect.top + gap}px` : 'auto'
  menu.style.maxHeight = `${Math.max(0, opensUp ? above : below)}px`
}

export function Dropdown<T extends string>({
  value,
  options,
  onChange,
  label,
  title,
  disabled = false,
  floating = false,
}: {
  value: T
  options: readonly DropdownOption<T>[]
  onChange: (value: T) => void
  label?: string
  title?: string
  disabled?: boolean
  floating?: boolean
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const active = options.find((o) => o.value === value) ?? options[0]
  const expanded = open && !disabled

  function contains(target: EventTarget | null) {
    return target instanceof Node && (wrapRef.current?.contains(target) || menuRef.current?.contains(target))
  }

  useLayoutEffect(() => {
    const trigger = triggerRef.current
    const menu = menuRef.current
    if (!expanded || !trigger || !menu) return

    const position = () => { if (floating) placeFloatingMenu(trigger, menu) }
    position()
    const item = menu.querySelector<HTMLButtonElement>('[aria-selected="true"]') ?? menu.querySelector('button')
    item?.focus({ preventScroll: true })
    item?.scrollIntoView({ block: 'nearest' })
    if (!floating) return
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [expanded, floating])

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  useEffect(() => {
    if (!expanded) return
    const onDown = (e: PointerEvent) => {
      if (!contains(e.target)) setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [expanded])

  function closeAndFocus() {
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }

  function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      const option = (e.target as HTMLElement).closest<HTMLButtonElement>('button[role="option"]')
      option?.click()
      return
    }
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
      }
      closeAndFocus()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return

    const items = Array.from(e.currentTarget.querySelectorAll('button'))
    if (!items.length) return
    e.preventDefault()
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const offset = e.key === 'ArrowDown' ? 1 : -1
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (current + offset + items.length) % items.length
    items[next].focus()
  }

  const menu = (
    <div
      ref={menuRef}
      id={menuId}
      className={`dd__menu${floating ? ' dd__menu--floating' : ''}`}
      role="listbox"
      aria-label={label}
      aria-hidden={!expanded}
      inert={!expanded}
      data-open={expanded}
      onKeyDown={onMenuKey}
    >
      {options.map((opt, index) => (
        <button
          key={opt.value}
          type="button"
          role="option"
          tabIndex={-1}
          aria-selected={opt.value === value}
          className="dd__item"
          style={{ animationDelay: `${Math.min(index, 6) * 28}ms` }}
          onClick={() => {
            onChange(opt.value)
            closeAndFocus()
          }}
        >
          <span>{opt.label}</span>
          {opt.value === value && <Check size={14} strokeWidth={2.4} aria-hidden="true" />}
        </button>
      ))}
    </div>
  )

  return (
    <div className={`dd${floating ? ' dd--floating' : ''}`} ref={wrapRef} onBlur={(e) => {
      if (e.relatedTarget && !contains(e.relatedTarget)) setOpen(false)
    }}>
      <button
        ref={triggerRef}
        type="button"
        className={`dd__trigger${expanded ? ' dd__trigger--open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={expanded}
        aria-controls={menuId}
        aria-label={label ? `${label}: ${active?.label ?? ''}` : undefined}
        title={title}
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          setOpen(true)
        }}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="dd__value">{active?.label}</span>
        <ChevronDown size={15} strokeWidth={2} className="dd__arrow" aria-hidden="true" />
      </button>

      {floating ? createPortal(menu, document.body) : menu}
    </div>
  )
}
