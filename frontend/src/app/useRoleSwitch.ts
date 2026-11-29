import { useCallback } from "react"
import { useNavigate } from "react-router-dom"
import type { UserRole } from "@/types"
import { useToast } from "@/components/ui/toast"
import { useSession } from "./session"

/** "Switch role" from the user menu: roles belong to accounts, so it signs out and opens sign-in for the other account. */
export default function useRoleSwitch() {
  const { switchRole } = useSession()
  const navigate = useNavigate()
  const toast = useToast()
  return useCallback(
    async (role: UserRole) => {
      navigate(switchRole(role))
      toast.show(`Sign in with your ${role} account`)
    },
    [switchRole, navigate, toast],
  )
}
