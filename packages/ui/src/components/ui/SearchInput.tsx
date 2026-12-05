import { useId } from 'react'
import { Search } from 'lucide-react'

// A search box over what a section lists (the accounts in Users or Team, the taxes and fees),
// filtering as the user types
function SearchInput({
  label,
  value,
  onChange,
  className = 'w-full max-w-sm'
}: {
  // Its placeholder and accessible name
  label: string
  value: string
  onChange: (value: string) => void
  className?: string
}): React.JSX.Element {
  const id = useId()
  return (
    <div className={`relative ${className}`}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search
        size={16}
        className="pointer-events-none absolute inset-y-0 start-3 my-auto text-stone-400"
      />
      <input
        id={id}
        type="search"
        className="input ps-9"
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

export default SearchInput
