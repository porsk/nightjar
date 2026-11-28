interface SegmentedProps<T extends string> {
  name: string
  labelledBy: string
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  /** Looks and reads as locked. The reason belongs in the element that describedBy names. */
  locked?: boolean
  describedBy?: string
}

export function Segmented<T extends string>({
  name,
  labelledBy,
  options,
  value,
  onChange,
  locked = false,
  describedBy,
}: SegmentedProps<T>) {
  return (
    <div
      className="seg"
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-disabled={locked ? true : undefined}
      aria-describedby={describedBy}
    >
      {options.map((option) => (
        <label key={option.value}>
          <input
            className="visually-hidden"
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            aria-disabled={locked ? true : undefined}
            onChange={() => {
              if (!locked) onChange(option.value)
            }}
          />
          {option.label}
        </label>
      ))}
    </div>
  )
}
