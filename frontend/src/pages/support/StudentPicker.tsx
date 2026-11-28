import { useEffect, useState } from "react"
import { Input, type InputProps } from "@/components/ui"
import { api } from "@/lib/api"

export interface PickedStudent {
  id: string
  full_name: string
  email: string
}

const label = (s: PickedStudent) => `${s.full_name} · ${s.email}`

/** Searches students by name or email; picking one sets the value, and typing again clears it. */
export default function StudentPicker({
  value,
  onChange,
  ...inputProps
}: { value: PickedStudent | null; onChange: (student: PickedStudent | null) => void } & Omit<InputProps, "value" | "onChange">) {
  const [query, setQuery] = useState(value ? label(value) : "")
  const [results, setResults] = useState<PickedStudent[]>([])

  useEffect(() => {
    const q = query.trim()
    if (value || q.length < 2) {
      setResults([])
      return
    }
    let active = true
    const timer = window.setTimeout(() => {
      api
        .get<{ students: PickedStudent[] }>(`/support/students?q=${encodeURIComponent(q)}`, { bypassCache: true })
        .then((r) => active && setResults(r.students))
        .catch(() => active && setResults([]))
    }, 250)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [query, value])

  return (
    <div className="grid gap-1">
      <Input
        {...inputProps}
        value={query}
        placeholder="Search by student name or email"
        autoComplete="off"
        onChange={(e) => {
          setQuery(e.target.value)
          if (value) onChange(null)
        }}
      />
      {results.length > 0 && (
        <ul role="listbox" aria-label="Matching students" className="max-h-44 overflow-y-auto rounded-md border border-border bg-surface p-1">
          {results.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => {
                  onChange(s)
                  setQuery(label(s))
                }}
                className="flex w-full flex-col rounded px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-surface-2"
              >
                <span className="font-medium text-foreground">{s.full_name}</span>
                <span className="text-muted-foreground">{s.email}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
