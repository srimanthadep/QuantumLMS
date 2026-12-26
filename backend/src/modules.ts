import { classEmailSweep } from "./live/classEmails.js"
import { finishClassRecordings } from "./live/recording.js"
import { enqueueReminders, outboxSweep, notificationRoutes } from "./reliability/notifications.js"
import { placementModule } from "./placement/routes.js"
import { placementSweep } from "./placement/service.js"
import { assessmentModule } from "./assessments/routes.js"
import { completionSweep } from "./completion/service.js"
import { recordingModule } from "./recordings/routes.js"
import { liveModule } from "./live/routes.js"
import { lessonContentModule } from "./learning/lesson-content.js"
import { aiModule } from "./ai/routes.js"
import { scheduleSweep } from "./live/schedules.js"
import { paymentModule } from "./payments/routes.js"
import { startPaymentSweep } from "./payments/jobs.js"
import type { FastifyBaseLogger, FastifyInstance } from "fastify"
import type { AppContext } from "./context.js"
import { adminModule } from "./modules/admin/index.js"
import { evaluatorModule } from "./modules/evaluator/index.js"
import { studentModule } from "./modules/student/index.js"
import { supportModule } from "./modules/support/index.js"
import { teacherModule } from "./modules/teacher/index.js"
import { superAdminModule } from "./modules/super-admin/index.js"
import { startQuizSweep } from "./modules/student/quizzes.js"
import { startCleanupSweep } from "./storage/cleanup.js"

/** Route modules registered by the server (and by tests through buildApp). */
export const modules: ((app: FastifyInstance, ctx: AppContext) => Promise<void>)[] = [
  notificationRoutes,
  placementModule,
  assessmentModule,
  recordingModule,
  liveModule,
  lessonContentModule,
  aiModule,
  paymentModule,
  studentModule,
  evaluatorModule,
  supportModule,
  adminModule,
  teacherModule,
  superAdminModule,
]

/** Background jobs. Returns a function that stops them. */
export function startJobs(ctx: AppContext, log: FastifyBaseLogger): () => void {
  const stops = [startQuizSweep(ctx, log), startPaymentSweep(ctx, log), startCleanupSweep(ctx, log)]
  if (ctx.config.SCHEDULE_SWEEP_SECONDS) {
    let running = false
    const timer = setInterval(async () => {
      if (running) return
      running = true
      try { await scheduleSweep(ctx) } catch { log.error("Schedule generation failed; will retry") } finally { running = false }
    }, ctx.config.SCHEDULE_SWEEP_SECONDS*1000)
    timer.unref(); stops.push(() => clearInterval(timer))
  }
  if(ctx.config.COMPLETION_SWEEP_SECONDS) {
    let running=false
    const timer=setInterval(async()=>{if(running)return;running=true;try{await completionSweep(ctx.db)}catch{log.error("Completion check failed; will retry")}try{await placementSweep(ctx.db)}catch{log.error("Placement check failed; will retry")}finally{running=false}},ctx.config.COMPLETION_SWEEP_SECONDS*1000)
    timer.unref();stops.push(()=>clearInterval(timer))
  }
  if(ctx.config.NOTIFICATION_SWEEP_SECONDS) {
    let running=false
    const timer=setInterval(async()=>{if(running)return;running=true;try{await enqueueReminders(ctx)}catch{log.error("Reminder scheduling failed; will retry")}try{await finishClassRecordings(ctx)}catch{log.error("Class recordings could not be finished; will retry")}try{await outboxSweep(ctx)}catch{log.error("Notification delivery failed; will retry")}try{await classEmailSweep(ctx)}catch(e){log.error(`Class emails failed; will retry: ${e instanceof Error?e.message:"unknown"}`)}finally{running=false}},ctx.config.NOTIFICATION_SWEEP_SECONDS*1000)
    timer.unref();stops.push(()=>clearInterval(timer))
  }
  return () => stops.forEach((stop) => stop())
}
