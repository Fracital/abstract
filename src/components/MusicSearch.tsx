import { Search } from 'lucide-react'

export function MusicSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="mv-search">
      <Search size={15} aria-hidden="true" />
      <input
        type="search"
        aria-label="Search music"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search music"
        spellCheck={false}
      />
    </label>
  )
}
