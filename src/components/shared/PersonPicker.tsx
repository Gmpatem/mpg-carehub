import { cn } from '@/lib/cn'

export interface PersonPickerItem {
  id: string
  fullName: string
  rolesLabel: string
}

export interface PersonPickerProps {
  people: readonly PersonPickerItem[]
  onSelect: (id: string) => void
  className?: string
}

export function PersonPicker({
  people,
  onSelect,
  className,
}: PersonPickerProps) {
  return (
    <div
      data-slot="person-picker"
      className={cn(
        'grid grid-cols-1 gap-2 sm:grid-cols-2',
        people.length > 8 && 'max-h-64 overflow-y-auto pr-1',
        className,
      )}
    >
      {people.map((person, index) => (
        <button
          key={person.id}
          type="button"
          autoFocus={index === 0}
          onClick={() => onSelect(person.id)}
          className="flex h-control-lg w-full flex-col items-start justify-center rounded-md border border-control bg-surface px-4 text-left transition-colors duration-100 hover:bg-page active:translate-y-px active:bg-page outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
        >
          <span className="truncate text-base font-bold text-ink">
            {person.fullName}
          </span>
          <span className="truncate text-sm text-ink-quiet">
            {person.rolesLabel}
          </span>
        </button>
      ))}
    </div>
  )
}
