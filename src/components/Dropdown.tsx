import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import './Dropdown.css'

export type DropdownOption<T extends string> = {
  value: T
  label: string
}

export function Dropdown<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: DropdownOption<T>[]
  onChange: (value: T) => void
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const active = options.find((o) => o.value === value) ?? options[0]

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  return (
    <div className="dd" ref={wrapRef}>
      <button
        type="button"
        className={`dd__trigger ${open ? 'dd__trigger--open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="dd__value">{active?.label}</span>
        <ChevronDown size={15} strokeWidth={2} className="dd__arrow" aria-hidden="true" />
      </button>

      {open && (
        <div className="dd__menu" role="listbox" aria-label={label}>
          {options.map((opt) => {
            const selected = opt.value === value
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                className={`dd__item ${selected ? 'dd__item--selected' : ''}`}
                onClick={() => {
                  onChange(opt.value)
                  setOpen(false)
                }}
              >
                <span>{opt.label}</span>
                {selected && <Check size={14} strokeWidth={2.4} />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
