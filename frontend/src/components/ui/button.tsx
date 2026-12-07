import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { motion, type HTMLMotionProps } from "framer-motion"
import { Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { spring } from "@/lib/motion"

const buttonVariants = cva(
  "relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-[background-color,border-color,color,box-shadow,opacity,transform] duration-150 disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "kumo-btn",
        // Same gradient, ring and highlight as primary, in neutral greys; ghost stays plain for icon toolbars.
        secondary: "kumo-btn kumo-btn--neutral text-foreground",
        outline: "kumo-btn kumo-btn--neutral text-foreground",
        ghost: "text-muted-foreground hover:bg-surface-2 hover:text-foreground active:scale-[0.98]",
        danger: "kumo-btn kumo-btn--danger",
        link: "h-auto px-0 text-primary-text underline-offset-4 hover:underline",
        glass:
          "border border-white/15 bg-white/10 text-white backdrop-blur-md hover:bg-white/20 active:scale-[0.98] dark:border-white/10 dark:bg-white/5 dark:hover:bg-white/10",
        // Aliases kept for older callers
        default: "kumo-btn",
        destructive: "kumo-btn kumo-btn--danger",
      },
      size: {
        sm: "h-8 px-3 text-xs gap-1.5 leading-none text-center [&_svg]:size-3.5",
        md: "h-9 px-3.5 text-sm gap-1.5 leading-none text-center [&_svg]:size-4",
        lg: "h-11 px-5 text-[15px] gap-2 leading-none text-center [&_svg]:size-4",
        icon: "h-9 w-9 p-0 leading-none text-center [&_svg]:size-4",
        "icon-sm": "h-8 w-8 p-0 leading-none text-center [&_svg]:size-3.5",
        default: "h-9 px-3.5 text-sm gap-1.5 leading-none text-center [&_svg]:size-4",
      },
      block: {
        true: "w-full",
        false: "",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
      block: false,
    },
  },
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
  /** Shows a spinner, disables the button and sets aria-busy. */
  loading?: boolean
  leftIcon?: React.ReactNode
  rightIcon?: React.ReactNode
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant, size, block, asChild = false, loading = false, leftIcon, rightIcon, disabled, children, type, ...props },
    ref,
  ) => {
    const isKumo =
      variant === "primary" ||
      variant === "secondary" ||
      variant === "outline" ||
      variant === "default" ||
      variant === "danger" ||
      variant === "destructive" ||
      !variant

    const classes = cn(buttonVariants({ variant, size, block }), className)
    if (asChild) {
      return (
        <Slot ref={ref} className={cn(classes, "active:scale-[0.98] transition-transform")} {...props}>
          {children}
        </Slot>
      )
    }
    return (
      <motion.button
        ref={ref}
        type={type ?? "button"}
        className={classes}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        whileTap={disabled || loading ? undefined : { scale: 0.98 }}
        transition={spring.snappy}
        {...(props as HTMLMotionProps<"button">)}
      >
        {isKumo && <span className="kumo-btn__bg" aria-hidden="true" />}
        <span className="kumo-btn__content w-full h-full flex items-center justify-center text-center leading-none">
          {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : leftIcon}
          {children}
          {!loading && rightIcon}
        </span>
      </motion.button>
    )
  },
)
Button.displayName = "Button"

export { Button, buttonVariants }
export default Button
