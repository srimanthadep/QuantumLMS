import { lazy, Suspense, type ComponentProps } from "react"
import { Tooltip } from "@/components/ui/tooltip"

const Bot = lazy(() => import("bot-avatars").then((m) => ({ default: m.BotAvatar })))

/** The Clover bot, loaded on its own after the page so it stays out of the first download. */
export function BotAvatar(props: ComponentProps<typeof Bot>) {
  return (
    <Suspense fallback={<span aria-hidden="true" className="block rounded-full bg-primary/15" style={{ width: props.size, height: props.size }} />}>
      <Bot {...props} />
    </Suspense>
  )
}

interface CloverAssistantButtonProps {
  onOpen: () => void
}

/**
 * One persistent assistant launcher: the Clover bot on its own, with no chip
 * behind it, fixed above the viewport's lower-right edge and independent of
 * the portal, scroll position or sidebar mode.
 */
export default function CloverAssistantButton({ onOpen }: CloverAssistantButtonProps) {
  return (
    <Tooltip content="Open Clover AI assistant" side="left">
      <button
        type="button"
        onClick={onOpen}
        aria-label="Open Clover assistant"
        className="fixed bottom-[calc(var(--dock-space,0px)+1.25rem)] right-5 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-surface shadow-md border border-border transition-transform duration-200 hover:-translate-y-1 hover:shadow-lg focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30 active:scale-95 sm:bottom-[calc(var(--dock-space,0px)+1.5rem)] sm:right-6"
      >
        <BotAvatar
          type="clover"
          face="mouth"
          state="default"
          size={40}
          shading="plastic"
          highlight={1.1}
          rim={0.7}
          turn={0.6}
          jumpEvery={0}
          aria-hidden="true"
        />
      </button>
    </Tooltip>
  )
}
