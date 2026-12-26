import EnrollmentDialog, { type EnrollmentTarget } from "@/components/student/EnrollmentDialog"
import { useState, useEffect, useCallback, useMemo, lazy, Suspense } from "react"
import AppShell from "@/components/shell/AppShell"
import type { NotificationSource, ShellNotification } from "@/components/shell/NotificationsMenu"
import PageTransition from "@/components/motion/PageTransition"
import type { StudentNavPage, CourseItem } from "./studentTypes"
import { PageSkeleton } from "@/components/ui/skeleton"
import StudentDataProvider, { useStudentData } from "./data/StudentDataProvider"
import { useLiveClassAlerts } from "./data/useLiveClassAlerts"
import { useActiveTimePing } from "./data/useActiveTimePing"
import type { SubmissionInput } from "./data/actions"
import { relTime } from "./studentUtils"
const StudentDashboardPage = lazy(() => import("./StudentDashboardPage"))
const MyCoursesPage = lazy(() => import("./MyCoursesPage"))
const CourseDetailsPage = lazy(() => import("./CourseDetailsPage"))
const SchedulePage = lazy(() => import("./SchedulePage"))
const AssessmentsPage = lazy(() => import("./AssessmentsPage"))
const GradesPage = lazy(() => import("./GradesPage"))
const CommunityPage = lazy(() => import("./CommunityPage"))
const CareerHubPage = lazy(() => import("./CareerHubPage"))
const StudentSettingsPage = lazy(() => import("./StudentSettingsPage"))
const SupportHelpPage = lazy(() => import("./SupportHelpPage"))
const MyNotesPage = lazy(() => import("./MyNotesPage"))
const LiveClassPage = lazy(() => import("./LiveClassPage"))
const AlumniPage = lazy(() => import("./AlumniPage"))
const StudentTour = lazy(() => import("./StudentTour"))

/** Notification links (set by the backend) -> student pages. */
const NOTIFICATION_PAGE: Record<string, StudentNavPage> = {
  announcements: "Announcements",
  support: "Support & Help",
  assessments: "Assessments",
  quizzes: "Quizzes",
  certificates: "Certificates",
  grades: "Grades",
  courses: "My Courses",
  alumni: "Alumni",
  placements: "Jobs & Applications",
}

/** Shell nav id -> student page. */
const NAV_TO_PAGE: Record<string, StudentNavPage> = {
  dashboard: "Dashboard",
  courses: "My Courses",
  schedule: "Schedule",
  assessments: "Assessments",
  grades: "Grades & Certificates",
  alumni: "Alumni",
  notes: "My Notes",
  community: "Community",
  career: "Career Hub",
  support: "Support & Help",
  settings: "Settings",
}

function navIdFor(page: StudentNavPage): string {
  switch (page) {
    case "My Courses":
    case "Course Details":
      return "courses"
    case "Live Class":
    case "Live Classes":
    case "Schedule":
    case "Timetable":
    case "Attendance":
      return "schedule"
    case "Assessments":
    case "Assignments":
    case "Quizzes":
      return "assessments"
    case "Grades & Certificates":
    case "Grades":
    case "Certificates":
      return "grades"
    case "Alumni":
    case "Alumni Placements":
      return "alumni"
    case "My Notes":
      return "notes"
    case "Community":
    case "Communication":
    case "Discussions":
      return "community"
    case "Career Hub":
    case "Jobs & Applications":
    case "Mock Interview":
    case "Resume Building":
      return "career"
    case "Support & Help":
    case "Support":
    case "Help Center":
      return "support"
    case "Settings":
    case "Profile":
      return "settings"
    default:
      return "dashboard"
  }
}


interface StudentPortalProps {
  onOpenAiModal: () => void
  onLogout: () => void
  onToast: (msg: string) => void
}

// Normalize any route or query string to a valid StudentNavPage
function parseInitialTab(): StudentNavPage {
  if (typeof window === "undefined") return "Dashboard"
  try {
    const params = new URLSearchParams(window.location.search)
    const pageParam = params.get("page") || params.get("tab")
    const hash = window.location.hash.replace("#", "")
    const target = (pageParam || hash || "").toLowerCase().trim()

    if (["placements","jobs","jobs & applications","jobs-and-applications"].includes(target)) return "Jobs & Applications"
    // Sub-pages navigateTo writes into the URL: they reopen on their own tab, not their section's first one.
    if (target === "quizzes") return "Quizzes"
    if (target === "certificates") return "Certificates"
    if (target === "mock-interview") return "Mock Interview"
    if (
      target === "live-class" ||
      target === "live-classes" ||
      target === "live class" ||
      target === "live classes" ||
      target === "live"
    )
      return "Live Class"
    if (target === "timetable") return "Timetable"
    if (target === "events" || target === "events-and-notices") return "Events & Notices"
    if (target === "announcements") return "Announcements"
    if (target === "schedule" || target === "calendar") return "Schedule"
    if (target === "attendance") return "Attendance"
    if (
      target === "my-courses" ||
      target === "courses" ||
      target === "my courses" ||
      target === "my-learning" ||
      target === "explore-courses"
    )
      return "My Courses"
    if (
      target === "course-details" ||
      target === "course details" ||
      target === "materials"
    )
      return "Course Details"
    if (
      target === "assessments" ||
      target === "assignments" ||
      target === "quizzes" ||
      target === "tests" ||
      target === "submissions"
    )
      return "Assessments"
    if (
      target === "grades-and-certificates" ||
      target === "grades" ||
      target === "certificates" ||
      target === "credentials" ||
      target === "gpa"
    )
      return "Grades & Certificates"
    if (
      target === "community" ||
      target === "communication" ||
      target === "discussions" ||
      target === "forums" ||
      target === "study-groups"
    )
      return "Community"
    if (
      target === "career-hub" ||
      target === "career hub" ||
      target === "career" ||
      target === "mock-interview" ||
      target === "mock interview" ||
      target === "resume-building" ||
      target === "resume"
    )
      return "Career Hub"
    if (
      target === "alumni" ||
      target === "alumni-placements" ||
      target === "alumni placements" ||
      target === "placements"
    )
      return "Alumni"
    if (target === "my-notes" || target === "notes") return "My Notes"
    if (target === "profile") return "Profile"
    if (target === "settings") return "Settings"
    if (
      target === "support-help" ||
      target === "support-and-help" ||
      target === "support & help" ||
      target === "support" ||
      target === "help" ||
      target === "help-center"
    )
      return "Support & Help"
    if (target === "dashboard" || target === "home") return "Dashboard"
  } catch {
    // fallback
  }
  return "Dashboard"
}

function courseFromUrl(): string | null {
  if (typeof window === "undefined") return null
  return new URLSearchParams(window.location.search).get("course")
}

/** Signs the student in and loads their data, then renders the portal. */
export default function StudentPortal(props: StudentPortalProps) {
  return (
    <StudentDataProvider>
      <StudentPortalBody {...props} />
    </StudentDataProvider>
  )
}

function StudentPortalBody({ onOpenAiModal, onLogout, onToast }: StudentPortalProps) {
  const data = useStudentData()
  const { courses, catalog, assignments, quizzes } = data.view
  const [activeTab, setActiveTabState] = useState<StudentNavPage>(() => parseInitialTab())
  const [enrollmentCourse, setEnrollmentCourse] = useState<CourseItem | null>(null)
  const [enrollmentBatch, setEnrollmentBatch] = useState<Extract<EnrollmentTarget, { kind: "batch" }> | null>(null)
  const [batchRefreshKey, setBatchRefreshKey] = useState(0)
  const [selectedCourseId, setSelectedCourseId] = useState<string>(() => courseFromUrl() ?? courses[0]?.id ?? catalog[0]?.id ?? "")

  // Navigate helper that updates URL history cleanly
  const navigateTo = useCallback((page: StudentNavPage, courseId?: string) => {
    setActiveTabState(page)
    if (courseId) setSelectedCourseId(courseId)
    document.getElementById("main")?.scrollTo({ top: 0 })
    try {
      const slug = page.toLowerCase().replace(/\s+/g, "-").replace("&", "and")
      const url = new URL(window.location.href)
      url.searchParams.set("page", slug)
      if (page === "Course Details" && courseId) url.searchParams.set("course", courseId)
      else if (page !== "Course Details") url.searchParams.delete("course")
      window.history.pushState(null, "", url.toString())
    } catch {
      // ignore
    }
  }, [])

  // The walkthrough opens on a learner's first visit, then only from Support.
  const { profile, updateProfile, isDemo } = data
  const uiState = (profile.ui_state ?? {}) as Record<string, unknown>
  const [touring, setTouring] = useState(!isDemo && !uiState.tour_done)
  const showInTour = useCallback((navId: string) => {
    setActiveTabState(NAV_TO_PAGE[navId])
    document.getElementById("main")?.scrollTo({ top: 0 })
  }, [])
  const endTour = () => {
    setTouring(false)
    navigateTo("Dashboard")
    // Not saved (offline, say): the tour simply opens again next time.
    if (!uiState.tour_done) updateProfile({ ui_state: { ...uiState, tour_done: true } as never }).catch(() => undefined)
  }

  // Toasts when a class is about to start or has started.
  useLiveClassAlerts(useCallback(() => navigateTo("Timetable"), [navigateTo]))
  // Counts the minutes the learner is actually using the portal (their teachers see it as active time).
  useActiveTimePing()

  useEffect(() => {
    const handlePopState = () => {
      setActiveTabState(parseInitialTab())
      const c = courseFromUrl()
      if (c) setSelectedCourseId(c)
    }
    window.addEventListener("popstate", handlePopState)
    return () => window.removeEventListener("popstate", handlePopState)
  }, [])

  const handleEnrollCourse = (course: CourseItem) => setEnrollmentCourse(course)

  const handleSubmitAssignment = async (id: string, input: SubmissionInput) => {
    await data.submitAssignment(id, input)
    onToast("Assignment submitted for evaluation")
  }

  const { notifications: notificationRows, markNotificationRead, markAllNotificationsRead } = data
  const notifications = useMemo<NotificationSource>(
    () => ({
      items: notificationRows.map((n) => ({ id: n.id, title: n.title, message: n.message, timestamp: relTime(n.created_at, data.now), read: !!n.read_at, kind: n.kind as ShellNotification["kind"] })),
      onSelect: (n) => {
        markNotificationRead(n.id)
        const row = notificationRows.find((r) => r.id === n.id)
        const page = row?.link ? NOTIFICATION_PAGE[row.link] : undefined
        if (page) navigateTo(page)
      },
      onMarkAllRead: markAllNotificationsRead,
    }),
    [notificationRows, markNotificationRead, markAllNotificationsRead, navigateTo, data.now],
  )

  const renderPage = () => {
    switch (activeTab) {
      case "My Courses":
        return (
          <MyCoursesPage
            onNavigate={navigateTo}
            onToast={onToast}
            onSelectCourse={setSelectedCourseId}
            onEnrollCourse={handleEnrollCourse}
            onJoinBatch={setEnrollmentBatch}
            batchRefreshKey={batchRefreshKey}
            courses={courses}
            catalog={catalog}
          />
        )
      case "Course Details":
        return (
          <CourseDetailsPage
            selectedCourseId={selectedCourseId}
            courses={[...courses, ...catalog]}
            onSelectCourse={(id) => navigateTo("Course Details", id)}
            onBackToCourses={() => navigateTo("My Courses")}
            onNavigate={navigateTo}
            onToast={onToast}
            onOpenAiModal={onOpenAiModal}
            onEnrollCourse={handleEnrollCourse}
            assignments={assignments}
            onSubmitAssignment={handleSubmitAssignment}
            quizzes={quizzes}
          />
        )
      case "Live Class":
      case "Live Classes":
        return (
          <LiveClassPage
            onNavigate={navigateTo}
            onToast={onToast}
            onSubmitAssignment={handleSubmitAssignment}
          />
        )
      case "Schedule":
      case "Timetable":
      case "Attendance":
      case "Events & Notices":
      case "Announcements":
        return (
          <SchedulePage
            key={activeTab}
            onToast={onToast}
            onNavigate={navigateTo}
            initialTab={
              activeTab === "Attendance" ? "attendance" : activeTab === "Events & Notices" ? "events" : activeTab === "Announcements" ? "announcements" : activeTab === "Timetable" ? "timetable" : "calendar"
            }
          />
        )
      case "Assessments":
      case "Assignments":
      case "Quizzes":
        return (
          <AssessmentsPage
            assignments={assignments}
            onSubmitAssignment={handleSubmitAssignment}
            quizzes={quizzes}
            onToast={onToast}
            initialTab={activeTab === "Quizzes" ? "quizzes" : "assignments"}
          />
        )
      case "Grades & Certificates":
      case "Grades":
      case "Certificates":
        return <GradesPage onToast={onToast} onNavigate={navigateTo} initialView={activeTab === "Certificates" ? "certificates" : "grades"} />
      case "Community":
      case "Communication":
      case "Discussions":
        return <CommunityPage onToast={onToast} />
      case "Career Hub":
      case "Jobs & Applications":
      case "Mock Interview":
      case "Resume Building":
        return (
          <CareerHubPage
            onToast={onToast}
            onNavigate={navigateTo}
            onOpenAiModal={onOpenAiModal}
            initialTab={activeTab === "Resume Building" ? "resume" : activeTab === "Mock Interview" ? "interviews" : "jobs"}
          />
        )
      case "Settings":
      case "Profile":
        return <StudentSettingsPage onToast={onToast} onNavigate={navigateTo} onLogout={onLogout} initialTab="profile" />
      case "Support & Help":
      case "Support":
      case "Help Center":
        return <SupportHelpPage onStartTour={() => setTouring(true)} onToast={onToast} onOpenAiModal={onOpenAiModal} onNavigate={navigateTo} />
      case "My Notes":
        return <MyNotesPage onToast={onToast} />
      case "Alumni":
      case "Alumni Placements":
        return <AlumniPage onNavigate={navigateTo} onToast={onToast} />
      default:
        return <StudentDashboardPage onNavigate={navigateTo} onToast={onToast} courses={courses} assignments={assignments} quizzes={quizzes} />
    }
  }

  return (
    <AppShell role="Student" activeId={navIdFor(activeTab)} onNavigate={(id) => navigateTo(NAV_TO_PAGE[id] ?? "Dashboard")} notifications={notifications}>
      {enrollmentCourse && <EnrollmentDialog key={enrollmentCourse.id} target={{ kind: "course", id: enrollmentCourse.id, title: enrollmentCourse.title }} onClose={() => setEnrollmentCourse(null)} onEnrolled={async () => { await data.reloadCore(); onToast("Your enrollment is confirmed."); navigateTo("Course Details", enrollmentCourse.id) }} />}
      {enrollmentBatch && <EnrollmentDialog key={enrollmentBatch.id} target={enrollmentBatch} onClose={() => setEnrollmentBatch(null)} onEnrolled={async () => { setBatchRefreshKey((k) => k + 1); onToast("You have joined the batch."); setEnrollmentBatch(null) }} />}
      <PageTransition transitionKey={activeTab === "Course Details" ? `course-${selectedCourseId}` : activeTab} className="w-full">
        <Suspense fallback={<PageSkeleton />}>{renderPage()}</Suspense>
      </PageTransition>
      {touring && <Suspense fallback={null}><StudentTour name={profile.full_name.split(" ")[0]} onShow={showInTour} onClose={endTour} /></Suspense>}
    </AppShell>
  )
}
