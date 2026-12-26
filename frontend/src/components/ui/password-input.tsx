import { useState } from "react"
import { Eye, EyeOff } from "lucide-react"
import { Input, type InputProps } from "./input"

/** A password field with a show/hide button. */
export default function PasswordInput(props: Omit<InputProps, "type" | "trailing">) {
  const [shown, setShown] = useState(false)
  const Icon = shown ? EyeOff : Eye
  return (
    <Input
      {...props}
      type={shown ? "text" : "password"}
      trailing={
        <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown} className="rounded p-1 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          <Icon className="size-4" aria-hidden="true" />
        </button>
      }
    />
  )
}
