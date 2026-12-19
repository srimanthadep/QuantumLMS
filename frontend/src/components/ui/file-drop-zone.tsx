import { useState } from "react"
import { FileText, Upload, X, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export const fileSizeLabel = (bytes: number) =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

export interface FileDropZoneProps {
  /** Called with the picked or dropped files (one unless `multiple`). */
  onFiles: (files: File[]) => void
  accept?: string
  multiple?: boolean
  disabled?: boolean
  /** Main line of the empty zone. */
  title?: string
  /** Second line, e.g. the allowed formats. */
  hint?: React.ReactNode
  /** When set, the zone shows this file instead, with a remove button if `onClear` is given. */
  file?: File | null
  onClear?: () => void
  fileIcon?: LucideIcon
  className?: string
}

/** The app's one file picker: a dashed zone to click or drop files on. */
export function FileDropZone({ onFiles, accept, multiple, disabled, title = "Drop a file here or choose one", hint, file, onClear, fileIcon: FileIcon = FileText, className }: FileDropZoneProps) {
  const [dragOver, setDragOver] = useState(false)
  const take = (list: FileList | null | undefined) => {
    const files = Array.from(list ?? [])
    if (files.length && !disabled) onFiles(multiple ? files : files.slice(0, 1))
  }

  if (file)
    return (
      <div className={cn("flex items-center gap-3 rounded-lg border border-border bg-surface-2 px-3 py-3", className)}>
        <FileIcon className="h-5 w-5 shrink-0 text-primary-text" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">{file.name}</p>
          <p className="text-caption text-muted-foreground">{fileSizeLabel(file.size)}</p>
        </div>
        {onClear && !disabled && (
          <button type="button" aria-label="Remove file" className="rounded p-1 text-muted-foreground hover:text-foreground" onClick={onClear}>
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    )

  return (
    <label
      onDragOver={(e) => {
        e.preventDefault()
        if (!disabled) setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        take(e.dataTransfer.files)
      }}
      className={cn(
        "flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center transition-colors focus-within:border-primary focus-within:ring-[3px] focus-within:ring-primary/20",
        disabled ? "cursor-not-allowed border-border-strong opacity-60" : dragOver ? "cursor-pointer border-primary bg-primary-soft/60" : "cursor-pointer border-border-strong hover:border-primary-border hover:bg-primary-soft/40",
        className,
      )}
    >
      <input
        type="file"
        className="sr-only"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(e) => {
          take(e.target.files)
          e.target.value = ""
        }}
      />
      <Upload className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
      <span className="text-sm font-medium text-foreground">{title}</span>
      {hint && <span className="text-caption text-muted-foreground">{hint}</span>}
    </label>
  )
}

export default FileDropZone
