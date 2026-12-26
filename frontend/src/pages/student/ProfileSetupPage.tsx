import { useEffect, useRef, useState, type FormEvent } from "react"
import { Camera } from "lucide-react"
import { useSession } from "@/app/session"
import { Button, Field, Input } from "@/components/ui"
import SwingingLanyardBadge from "@/components/ui/SwingingLanyardBadge"
import { toApiError } from "@/lib/api"
import { cn } from "@/lib/utils"
import { saveSetup, uploadAvatar } from "./data/actions"
import PhotoPositionDialog from "./PhotoPositionDialog"

type FieldName = "photo" | "first" | "last" | "phone"

/** Shown once, before the portal opens: every learner gives their name, photo and phone number (the API decides who still has to). */
export default function ProfileSetupPage() {
  const { user, logout, refresh } = useSession()
  const [form, setForm] = useState(() => {
    const [first = "", ...rest] = user.name.trim().split(/\s+/)
    return { first, last: rest.join(" "), phone: "" }
  })
  const [photo, setPhoto] = useState<{ file: File; preview: string; original: File } | null>(null)
  const [positioning, setPositioning] = useState<File | null>(null)
  const [errors, setErrors] = useState<Partial<Record<FieldName | "form", string>>>({})
  const [busy, setBusy] = useState(false)
  // Kept so that a corrected phone number doesn't send the photo again.
  const uploaded = useRef<{ file: File; url: string } | null>(null)

  useEffect(() => {
    document.title = "Set up your profile · Quantum School of AI"
    return () => { document.title = "Quantum School of AI" }
  }, [])
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.preview) }, [photo])

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const name = `${form.first} ${form.last}`.trim()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const missing = {
      ...(photo ? {} : { photo: "Add your photo." }),
      ...(form.first.trim() ? {} : { first: "Enter your first name." }),
      ...(form.last.trim() ? {} : { last: "Enter your last name." }),
      ...(form.phone.trim() ? {} : { phone: "Enter your phone number." }),
    }
    setErrors(missing)
    if (!photo || Object.keys(missing).length) return
    setBusy(true)
    try {
      if (uploaded.current?.file !== photo.file) uploaded.current = { file: photo.file, url: await uploadAvatar(photo.file) }
      await saveSetup({ first_name: form.first, last_name: form.last, phone: form.phone, avatar_url: uploaded.current.url })
      await refresh()
    } catch (err) {
      const { code, message } = toApiError(err)
      setErrors({ [code === "phone" || code === "photo" ? code : "form"]: message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative min-h-dvh bg-background lg:grid lg:grid-cols-[minmax(32rem,1fr)_1fr]">
      <main className="px-6 pb-12 pt-6 sm:px-12 lg:flex lg:flex-col lg:py-10 lg:pl-[6vw] lg:pr-0">
        <div className="flex items-center gap-3">
          <img src="/assets/logo.png" alt="" className="h-8 w-auto shrink-0" />
          <p className="font-semibold text-foreground">Quantum School of AI</p>
        </div>
        <form onSubmit={submit} noValidate className="mx-auto mt-10 w-full max-w-md space-y-7 lg:mx-0 lg:my-auto lg:py-10">
          <div>
            <h1 className="text-h2 font-semibold text-foreground sm:text-h1">Set up your profile</h1>
            <p className="mt-3 text-body-lg text-muted-foreground">Your school needs these details before you start. All of them are required.</p>
          </div>

          <div>
            <label className="group flex w-fit cursor-pointer items-center gap-5 rounded-xl focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-ring">
              <span className={cn("flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-surface text-muted-foreground transition-colors group-hover:border-primary", photo ? "border-border" : errors.photo ? "border-dashed border-danger" : "border-dashed border-border-strong")}>
                {photo ? <img src={photo.preview} alt="Your photo" className="size-full object-cover" /> : <Camera className="size-7" aria-hidden="true" />}
              </span>
              <span>
                <span className="block font-medium text-primary-text group-hover:underline">{photo ? "Change photo" : "Add your photo"}</span>
                <span className="mt-1 block text-sm text-muted-foreground">A clear picture of your face. Your teachers and classmates see it.</span>
              </span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                aria-invalid={errors.photo ? true : undefined}
                aria-describedby={errors.photo ? "setup-photo-error" : undefined}
                onChange={(e) => {
                  const picked = e.target.files?.[0]
                  e.target.value = ""
                  if (picked) setPositioning(picked)
                }}
              />
            </label>
            {photo && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setPositioning(photo.original)}>Adjust position</Button>}
            {errors.photo && <p id="setup-photo-error" role="alert" className="mt-2 text-caption font-medium text-danger">{errors.photo}</p>}
          </div>

          <div className="space-y-5">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="First name" error={errors.first}>
                <Input value={form.first} onChange={set("first")} autoComplete="given-name" maxLength={59} className="h-12 text-body-lg" />
              </Field>
              <Field label="Last name" error={errors.last}>
                <Input value={form.last} onChange={set("last")} autoComplete="family-name" maxLength={59} className="h-12 text-body-lg" />
              </Field>
            </div>
            <Field label="Phone number" error={errors.phone} hint="Other students can't see this.">
              <Input value={form.phone} onChange={set("phone")} type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" maxLength={40} className="h-12 text-body-lg" />
            </Field>
            {errors.form && <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm text-danger">{errors.form}</p>}
            <Button type="submit" loading={busy} className="h-12 w-full text-body-lg">Save and continue</Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Signed in as {user.email}.{" "}
            <button type="button" onClick={logout} className="rounded font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">Sign out</button>
          </p>
        </form>
      </main>
      <PhotoPositionDialog
        file={positioning}
        onClose={() => setPositioning(null)}
        onDone={(file) => {
          if (positioning) setPhoto({ file, preview: URL.createObjectURL(file), original: positioning })
          setErrors((x) => ({ ...x, photo: undefined }))
        }}
        onError={(message) => setErrors((x) => ({ ...x, photo: message }))}
      />

      {/* The same ID card that hangs on their dashboard, filled in as they type. */}
      <div aria-hidden="true" className="sticky top-0 hidden h-dvh bg-[radial-gradient(circle,var(--border)_1.5px,transparent_1.6px)] bg-[length:20px_20px] lg:block">
        <SwingingLanyardBadge
          size={360}
          ropeLength={24}
          anchorY={0}
          strapSpread={105}
          strapWidth={32}
          stretch={350}
          strapColor="var(--primary)"
          image={{ src: photo?.preview }}
          name={name || "Your name"}
          style={{ width: "100%", height: "100%" }}
        />
      </div>
    </div>
  )
}
