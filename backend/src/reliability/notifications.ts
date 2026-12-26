import { randomUUID } from "node:crypto"
import { and, desc, eq, sql } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import type { AppContext } from "../context.js"
import type { Tx } from "../db/client.js"
import { notification_outbox, notifications, profiles, users } from "../db/schema.js"
import { authenticate, me } from "../http.js"
import type { DeliveryOptions } from "../modules/student/notify.js"
import { offeringScope } from "../assessments/access.js"
import { publishRealtime } from "./realtime.js"
import { fmtLocal, zoneLabel } from "../lib/time.js"

async function allowed(tx:Tx,ctx:AppContext,row:typeof notification_outbox.$inferSelect) {
  const [user]=await tx.select().from(users).where(eq(users.id,row.recipient_id));if(!user||user.disabled_at)return false
  const [profile]=await tx.select().from(profiles).where(eq(profiles.id,row.recipient_id))
  const prefs=(profile?.notification_prefs??{}) as Record<string,unknown>
  if(row.preference&&[false,"false"].includes(prefs[row.preference] as boolean|string))return false
  const g=row.guard as Record<string,string>
  if(g.batch) {
    const scope=await tx.execute(sql`select 1 from lms.batch_registrations br where br.student_id=${row.recipient_id}::uuid and br.batch_id=${g.batch} and br.state='confirmed' limit 1`)
    if(!scope.rows.length)return false
  }
  if(g.session) {
    const live=await tx.execute(sql`select 1 from lms.live_sessions where id=${g.session} and status='Scheduled' and starts_at=${g.starts}::timestamptz and starts_at>now()`)
    if(!live.rows.length)return false
  }
  if(g.recording) {
    if(!ctx.config.REPLAY_ENABLED)return false
    const replay=await tx.execute(sql`select 1 from lms.recordings r left join lms.cohort_batches b on b.id=r.batch_id join lms.media_assets a on a.id=r.asset_id
      where r.id=${g.recording} and r.version=${Number(g.version)} and r.status='Published' and a.state='ready' and (coalesce(b.replay_enabled,true) or r.session_id is null) and r.release_at<=now() and r.expires_at>now()`)
    if(!replay.rows.length)return false
  }
  if(g.assessment) {
    const scope=await tx.execute(sql`select ao.id from lms.assessment_offerings ao where ao.id=${g.assessment}::uuid and ${offeringScope(row.recipient_id)} and (ao.available_from is null or ao.available_from<=now())`)
    if(!scope.rows.length||g.due&&new Date(g.due)<=new Date())return false
  }
  if(g.placement){const result=await tx.execute(sql`select 1 from lms.placement_memberships m join lms.placement_tracks t on t.id=m.track_id join lms.completion_credentials c on c.completion_id=m.completion_id where m.id=${g.placement}::uuid and m.eligibility='Eligible' and t.active and c.revoked_at is null`);if(!result.rows.length)return false}
  if(g.credential){const result=await tx.execute(sql`select 1 from lms.completion_credentials where id=${g.credential} and revoked_at is null`);if(!result.rows.length)return false}
  return true
}
/** Row locks plus the delivery transaction make restart/duplicate workers safe. Failures retry indefinitely with capped backoff. */
export async function outboxSweep(ctx:AppContext,options:{limit?:number;beforeDelivery?:(row:typeof notification_outbox.$inferSelect)=>Promise<void>}={}) {
  let count=0
  for(let i=0;i<(options.limit??200);i++) {
    const handled=await ctx.db.transaction(async tx=>{
      const [row]=await tx.select().from(notification_outbox).where(sql`delivered_at is null and skipped_at is null and available_at<=now()`).orderBy(notification_outbox.available_at).limit(1).for("update",{skipLocked:true})
      if(!row)return false
      try {
        await tx.transaction(async delivery=>{
          if(!await allowed(delivery,ctx,row)){await delivery.update(notification_outbox).set({skipped_at:new Date(),last_error:null}).where(eq(notification_outbox.id,row.id));return}
          await options.beforeDelivery?.(row)
          const [note]=await delivery.insert(notifications).values({id:row.id,student_id:row.recipient_id,kind:row.kind,title:row.title,message:row.message,link:row.link}).returning()
          await publishRealtime(delivery,`user:${row.recipient_id}`,"notification",note)
          await publishRealtime(delivery,"notifications","notification",{refresh:true})
          await delivery.update(notification_outbox).set({delivered_at:new Date(),attempts:row.attempts+1,last_error:null}).where(eq(notification_outbox.id,row.id))
        })
      } catch {
        await tx.update(notification_outbox).set({attempts:row.attempts+1,last_error:"Delivery failed; retry scheduled",available_at:new Date(Date.now()+Math.min(3600,2**Math.min(row.attempts+1,12))*1000)}).where(eq(notification_outbox.id,row.id))
      }
      return true
    })
    if(!handled)break;count++
  }
  return count
}
/** One outbox row per confirmed learner, in one statement: the same rows notify() writes (key, guard, preference). */
export async function notifyCohort(tx:Tx,batch:string,title:string,message:string,options:DeliveryOptions={}) {
  await tx.execute(sql`insert into lms.notification_outbox (event_key,recipient_id,kind,title,message,link,preference,available_at,guard)
    select ${options.key??randomUUID()}::text||':'||r.student_id,r.student_id,'class',${title}::text,${message}::text,${options.link??"schedule"}::text,'classes',
      coalesce(${options.availableAt??null}::timestamptz,now()),${JSON.stringify({batch,...options.guard})}::jsonb
    from (select distinct student_id from lms.batch_registrations where batch_id=${batch} and state='confirmed') r
    on conflict (event_key) do nothing`)
}
/** The same for a class without a batch: one row per invited person. */
export async function notifyInvited(tx:Tx,session:string,title:string,message:string,key:string=randomUUID()) {
  await tx.execute(sql`insert into lms.notification_outbox (event_key,recipient_id,kind,title,message,link,preference)
    select ${key}::text||':'||user_id,user_id,'class',${title}::text,${message}::text,'schedule','classes' from lms.session_invites where session_id=${session}
    on conflict (event_key) do nothing`)
}
/** Polling also covers learners admitted after a release. Deterministic keys make repeated/overlapping sweeps harmless. */
export async function enqueueReminders(ctx:AppContext) {
  await ctx.db.transaction(async tx=>{
    const sessions=await tx.execute(sql`select id,batch_id,title,starts_at,timezone from lms.live_sessions where status='Scheduled' and starts_at>now() and starts_at<=now()+${ctx.config.SESSION_REMINDER_MINUTES}*interval '1 minute'`)
    for(const s of sessions.rows){const starts=new Date(s.starts_at as string).toISOString();const message=`${s.title} starts at ${fmtLocal(new Date(starts),String(s.timezone||ctx.config.CAMPUS_TZ))}. Open your schedule to join.`,key=`session-reminder:${s.id}:${starts}`
      if(s.batch_id)await notifyCohort(tx,String(s.batch_id),"Class starting soon",message,{key,guard:{session:s.id,starts}})
      else await notifyInvited(tx,String(s.id),"Class starting soon",message,key)}
    // Learner and assessment pairs still owed a notice. Inserted set-wise with the keys and guards notify() would write;
    // `iso` matches Date.toISOString(), so rows from older releases still deduplicate.
    const owed=sql`(select * from (select distinct ao.id,ao.title,ao.quiz_id,g.student_id,
      case when ao.days_after_enrollment is null then ao.due_at else least(ao.due_at,(select min(starts_at) from lms.entitlement_grants where student_id=g.student_id and offer_id=ao.offer_id and batch_id is null)+ao.days_after_enrollment*interval '1 day') end as due
      from lms.assessment_offerings ao join lms.entitlement_grants g on g.course_id=ao.course_id
      where ao.status='Published' and ao.context<>'legacy' and (ao.available_from is null or ao.available_from<=now())
      and g.revoked_at is null and g.starts_at<=now() and (g.expires_at is null or g.expires_at>now())
      and ((ao.context='self_paced' and g.offer_id=ao.offer_id and g.batch_id is null) or (ao.context='batch' and g.batch_id=ao.batch_id and exists(select 1 from lms.batch_registrations br where br.batch_id=ao.batch_id and br.student_id=g.student_id and br.state='confirmed')))) p
      where p.due is null or p.due>now()) x`
    const iso=sql`to_char(x.due at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
    const link=sql`case when x.quiz_id is null then 'assessments' else 'quizzes' end`
    const guard=sql`jsonb_strip_nulls(jsonb_build_object('assessment',x.id,'due',${iso}))`
    await tx.execute(sql`insert into lms.notification_outbox (event_key,recipient_id,kind,title,message,link,preference,guard)
      select 'assessment-release:'||x.id||':'||x.student_id,x.student_id,'assessment','Assessment released',x.title||' is ready in your learning workspace.',${link},'assessments',${guard}
      from ${owed} where not exists(select 1 from lms.notification_outbox o where o.event_key='assessment-release:'||x.id||':'||x.student_id)
      on conflict (event_key) do nothing`)
    await tx.execute(sql`insert into lms.notification_outbox (event_key,recipient_id,kind,title,message,link,preference,guard)
      select 'assessment-due:'||x.id||':'||${iso}||':'||x.student_id,x.student_id,'assessment','Assessment due soon',
        x.title||' is due '||to_char(x.due at time zone ${ctx.config.CAMPUS_TZ}::text,'Mon FMDD, FMHH12:MI AM')||${` ${zoneLabel(new Date(), ctx.config.CAMPUS_TZ)}.`}::text,${link},'assessments',${guard}
      from ${owed} where x.due<=now()+${ctx.config.ASSESSMENT_DUE_REMINDER_HOURS}*interval '1 hour'
      on conflict (event_key) do nothing`)
    await tx.execute(sql`insert into lms.notification_outbox (event_key,recipient_id,kind,title,message,link)
      select 'threshold:'||b.id||':'||b.minimum||':'||u.id,u.id,'system','Registration target reached',
        b.name||' has reached its target of '||b.minimum||' paid registrations. Review its teachers and schedule before starting.','batches'
      from (select b.id,b.name,coalesce(b.minimum_paid_registrations,ceil(b.max_seats*0.6)) as minimum from lms.cohort_batches b
        where b.lifecycle in ('Recruiting','Ready','Scheduled') and (select count(*) from lms.batch_registrations r where r.batch_id=b.id and r.state='confirmed' and r.paid_at is not null)>=coalesce(b.minimum_paid_registrations,ceil(b.max_seats*0.6))) b
      join lms.users u on u.disabled_at is null and (u.role in ('Admin','Super Admin') or u.id in(select teacher_id from lms.batch_teachers where batch_id=b.id))
      on conflict (event_key) do nothing`)
  })
}
export async function notificationRoutes(app:FastifyInstance,ctx:AppContext){
  app.get("/api/notifications",{preHandler:authenticate(ctx)},async req=>ctx.db.select().from(notifications).where(eq(notifications.student_id,me(req).id)).orderBy(desc(notifications.created_at)).limit(100))
  app.post<{Params:{id:string}}>("/api/notifications/:id/read",{preHandler:authenticate(ctx)},async(req,reply)=>{await ctx.db.update(notifications).set({read_at:new Date()}).where(and(eq(notifications.id,req.params.id),eq(notifications.student_id,me(req).id)));return reply.code(204).send()})
}
