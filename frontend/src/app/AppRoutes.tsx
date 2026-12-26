import { lazy, Suspense, useCallback, type ComponentType, type ReactNode } from "react"
import { Navigate, Route, Routes, useNavigate } from "react-router-dom"
import type { UserRole } from "@/types"
import { useToast } from "@/components/ui/toast"
import { AiAssistantProvider, useAiAssistant } from "@/components/shell/AiAssistantDialog"
import { ROLE_HOME, useSession } from "./session"
import RequireRole from "./RequireRole"
import RouteFallback from "./RouteFallback"
import AuthGate from "./AuthGate"
import { api } from "@/lib/api"

const AuthPage = lazy(() => import("@/pages/auth/AuthPage"))
const StudentPortal = lazy(() => import("@/pages/student/StudentPortal"))
const ProfileSetupPage = lazy(() => import("@/pages/student/ProfileSetupPage"))
const TeacherPortal = lazy(() => import("@/pages/teacher/TeacherPortal"))
const EvaluatorPortal = lazy(() => import("@/pages/evaluator/EvaluatorPortal"))
const SupportPortal = lazy(() => import("@/pages/support"))
const AdminPortal = lazy(() => import("@/pages/admin/AdminPortal"))
const SuperAdminPortal = lazy(() => import("@/pages/super-admin/SuperAdminPortal"))
const NotFoundPage = lazy(() => import("@/pages/NotFoundPage"))
const VerifyCertificatePage = lazy(() => import("@/pages/VerifyCertificatePage"))
const QuantumLiveRoom = lazy(() => import("@/pages/live/QuantumLiveRoom"))

/** QuantumLive classrooms are shared by learners, teachers and admins; the API decides who may enter which class. */
function LiveRoute() {
  const { isLoading, isAuthenticated, role } = useSession()
  if (isLoading) return <RouteFallback variant="page" />
  if (!isAuthenticated) return <Navigate to={`/auth?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`} replace />
  if (!["Student", "Teacher", "Admin", "Super Admin"].includes(role)) return <Navigate to={ROLE_HOME[role]} replace />
  return (
    <Suspense fallback={<RouteFallback variant="page" />}>
      <SetupGate><QuantumLiveRoom /></SetupGate>
    </Suspense>
  )
}
/** Learners finish their profile before anything else opens, a class link from an email included. */
function SetupGate({ children }: { children: ReactNode }) {
  const { role, user } = useSession()
  return role === "Student" && user.needsSetup ? <ProfileSetupPage /> : children
}
const DesignSystemPage: ComponentType | null = import.meta.env.DEV ? lazy(() => import("@/pages/dev/DesignSystemPage")) : null

/** Callbacks every legacy portal expects. */
function usePortalProps() {
  const session = useSession()
  const toast = useToast()
  const navigate = useNavigate()
  const onToast = useCallback((msg: string) => toast.show(msg), [toast])
  const onLogout = useCallback(() => {
    session.logout()
    navigate("/auth")
    toast.show("You have been signed out.")
  }, [navigate, session, toast])
  return { currentUser: session.user, onToast, onLogout }
}

function Guard({ role, children }: { role: UserRole; children: ReactNode }) {
  return (
    <RequireRole role={role}>
      <Suspense fallback={<RouteFallback />}><SetupGate>{children}</SetupGate></Suspense>
    </RequireRole>
  )
}

/** Sign-in or sign-up. */
function AuthRoute({ mode }: { mode: "sign-in" | "sign-up" }) {
  return (
    <Suspense fallback={<RouteFallback variant="page" />}>
      <AuthPage mode={mode} />
    </Suspense>
  )
}

/** "/" sends signed-in people to their portal and everyone else to sign-in. */
function HomeRoute() {
  const { isLoading, isAuthenticated, role } = useSession()
  if (isLoading) return <RouteFallback variant="page" />
  return <Navigate to={isAuthenticated ? ROLE_HOME[role] : "/auth"} replace />
}

function StudentRoute() {
  const p = usePortalProps()
  const ai = useAiAssistant()
  return (
    <StudentPortal onOpenAiModal={() => ai.open()} onLogout={p.onLogout} onToast={p.onToast} />
  )
}

function TeacherRoute() {
  const p = usePortalProps()
  return (
    <AuthGate load={() => api.get<{ id: string }>("/me")} errorTitle="The teacher portal can't connect">
      {() => <TeacherPortal onToast={p.onToast} />}
    </AuthGate>
  )
}

function EvaluatorRoute() {
  return <EvaluatorPortal />
}

function SupportRoute() {
  const p = usePortalProps()
  const ai = useAiAssistant()
  return (
    <AuthGate
      load={() => api.get<{ total: number }>("/support/stats").then(() => ({ id: "support" }))}
      errorTitle="The support desk can't connect"
    >
      {() => <SupportPortal currentUser={p.currentUser} onOpenAiModal={() => ai.open()} onToast={p.onToast} />}
    </AuthGate>
  )
}

function AdminRoute({ role }: { role: "Admin" | "Super Admin" }) {
  const p = usePortalProps()
  return (
    <AuthGate
      load={() => api.get<{ stats: any }>("/admin/stats").then(() => ({ id: "admin" }))}
      errorTitle={`The ${role.toLowerCase()} portal can't connect`}
    >
      {() =>
        role === "Super Admin" ? (
          <SuperAdminPortal currentUser={p.currentUser} onToast={p.onToast} />
        ) : (
          <AdminPortal role={role} currentUser={p.currentUser} onToast={p.onToast} />
        )
      }
    </AuthGate>
  )
}

/** The whole route table. Every page is lazy-loaded into its own chunk. */
export default function AppRoutes() {
  const { user } = useSession()
  return (
    // Keyed by account so one person's assistant chat never carries over to the next person on the device.
    <AiAssistantProvider key={user.id}>
    <Routes>
      {/* Phase 2 replaces this redirect with the marketing landing page. */}
      <Route path="/" element={<HomeRoute />} />
      <Route path="/auth" element={<AuthRoute mode="sign-in" />} />
      <Route path="/sign-up" element={<AuthRoute mode="sign-up" />} />
      <Route path="/login" element={<Navigate to="/auth" replace />} />
      {/* Public: anyone with a shared certificate link can check it. */}
      <Route
        path="/verify/:credentialId"
        element={
          <Suspense fallback={<RouteFallback variant="page" />}>
            <VerifyCertificatePage />
          </Suspense>
        }
      />
      <Route path="/live/:sessionId" element={<LiveRoute />} />
      <Route
        path="/student/*"
        element={
          <Guard role="Student">
            <StudentRoute />
          </Guard>
        }
      />
      <Route
        path="/teacher/*"
        element={
          <Guard role="Teacher">
            <TeacherRoute />
          </Guard>
        }
      />
      <Route
        path="/evaluator/*"
        element={
          <Guard role="Evaluator">
            <EvaluatorRoute />
          </Guard>
        }
      />
      <Route
        path="/support/*"
        element={
          <Guard role="Support">
            <SupportRoute />
          </Guard>
        }
      />
      <Route
        path="/admin/*"
        element={
          <Guard role="Admin">
            <AdminRoute role="Admin" />
          </Guard>
        }
      />
      <Route
        path="/super-admin/*"
        element={
          <Guard role="Super Admin">
            <AdminRoute role="Super Admin" />
          </Guard>
        }
      />
      {DesignSystemPage && (
        <Route
          path="/design-system"
          element={
            <Suspense fallback={<RouteFallback variant="page" />}>
              <DesignSystemPage />
            </Suspense>
          }
        />
      )}
      <Route
        path="*"
        element={
          <Suspense fallback={<RouteFallback variant="page" />}>
            <NotFoundPage />
          </Suspense>
        }
      />
    </Routes>
    </AiAssistantProvider>
  )
}
