import { useCallback, useEffect, useState } from "react"
import { Button, CustomSelect, DateTimePicker, Input } from "@/components/ui"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { FileVideo, Upload, X } from "lucide-react"
import type { DatedSession } from "./LiveSessionsPanel"
import { ScheduleField } from "./SessionScheduleForm"
import RecordingPlayer, { type ReplayChapter } from "./RecordingPlayer"

type Recording = { id:string;session_id:string;title:string;summary:string;status:string;version:number;release_at:string;expires_at:string;batch_name:string;processing_state:string;processing_error:string|null;duration_seconds:number|null;approval_id?:string|null;approval_state?:string|null;approval_version?:number|null;approval_note?:string|null }
type Approval = {id:string;state:string;target_version:number;note:string;decision_note:string;created_at:string;decided_at:string|null}
type Detail = { recording:Recording & {asset_id:string}; approval?:Approval|null; asset:{id:string;state:string;error:string|null;duration_seconds:number|null;transcript:{start:number;end:number;text:string}[]}; chapters:ReplayChapter[] }
type Asset = {id:string;state:string;error:string|null;session_id:string|null;duration_seconds:number|null}
const local = (value:string) => {const d=new Date(value);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}

export default function RecordingLibrary({role,batchId,courseId,sessionId,recordingId}:{role:"Student"|"Teacher"|"Admin";batchId?:string;courseId?:string;sessionId?:string;recordingId?:string}) {
  const author=role!=="Student"
  const [rows,setRows]=useState<Recording[]>([]),[sessions,setSessions]=useState<DatedSession[]>([]),[selectedSession,setSelectedSession]=useState(sessionId??"")
  const [selected,setSelected]=useState(recordingId??""),[detail,setDetail]=useState<Detail|null>(null),[error,setError]=useState(""),[message,setMessage]=useState("")
  const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[file,setFile]=useState<File|null>(null),[progress,setProgress]=useState(0),[assets,setAssets]=useState<Asset[]>([]),[assetId,setAssetId]=useState("")
  const [globalEnabled,setGlobalEnabled]=useState(true),[batchEnabled,setBatchEnabled]=useState(true),[noticeId,setNoticeId]=useState(""),[notices,setNotices]=useState<{id:string;title:string;meeting_id:string;recording_start:string|null}[]>([])
  const [title,setTitle]=useState(""),[summary,setSummary]=useState(""),[release,setRelease]=useState(""),[expires,setExpires]=useState(""),[chapters,setChapters]=useState<ReplayChapter[]>([]),[playerKey,setPlayerKey]=useState(0)
  const [requestNote,setRequestNote]=useState(""),[dragOver,setDragOver]=useState(false)
  const [history,setHistory]=useState<{version:number;created_at:string;snapshot:{status:string;title:string}}[]>([])
  useEffect(()=>{setSelected(recordingId??"");setDetail(null);setError("")},[recordingId,batchId,courseId,sessionId])
  const currentSession=sessions.find(s=>s.id===selectedSession), targetBatch=batchId??currentSession?.batch_id
  const reload=useCallback(async()=>{
    try {const q=new URLSearchParams();if(batchId)q.set("batch_id",batchId);if(courseId)q.set("course_id",courseId);if(sessionId)q.set("session_id",sessionId)
      const r=await api.get<{recordings:Recording[];replay_enabled:boolean}>(`/recordings?${q}`,{bypassCache:true});setRows(r.recordings);setGlobalEnabled(r.replay_enabled)
    }catch(e){setError(e instanceof Error?e.message:"Unable to load recordings")}finally{setLoading(false)}
  },[batchId,courseId,sessionId])
  useEffect(()=>{void reload();const timer=window.setInterval(()=>void reload(),15000);return()=>window.clearInterval(timer)},[reload])
  useEffect(()=>{if(!author)return;let active=true;api.get<{sessions:DatedSession[]}>(`/sessions${batchId?`?batch_id=${encodeURIComponent(batchId)}`:""}`,{bypassCache:true}).then(r=>{if(!active)return;const ended=r.sessions.filter(s=>s.status==="Ended"&&s.actual_end&&(!courseId||s.course_id===courseId));setSessions(ended);setSelectedSession(sessionId??ended[0]?.id??"")}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[author,batchId,courseId,sessionId])
  const loadAssets=useCallback(async()=>{if(!author||!targetBatch||(!selectedSession&&role!=="Admin"))return;const r=await api.get<{assets:Asset[];replay_enabled:boolean}>(`/recordings/batches/${targetBatch}/assets${selectedSession?`?session_id=${encodeURIComponent(selectedSession)}`:""}`,{bypassCache:true});setAssets(r.assets);setBatchEnabled(r.replay_enabled)},[author,targetBatch,selectedSession,role])
  useEffect(()=>{void loadAssets().catch(e=>setError(e.message))},[loadAssets])
  useEffect(()=>{if(role!=="Admin")return;api.get<{notices:typeof notices}>("/recordings/provider-notices",{bypassCache:true}).then(r=>setNotices(r.notices)).catch(e=>setError(e.message))},[role])
  const loadDetail=useCallback(async()=>{if(!author||!selected)return;const r=await api.get<Detail>(`/recordings/${selected}`,{bypassCache:true});setDetail(r);setTitle(r.recording.title);setSummary(r.recording.summary);setRelease(local(r.recording.release_at));setExpires(local(r.recording.expires_at));setChapters(r.chapters)},[author,selected])
  useEffect(()=>{setDetail(null);setHistory([]);setRequestNote("");void loadDetail().catch(e=>setError(e.message))},[loadDetail])
  useEffect(()=>{if(!detail||!["queued","processing"].includes(detail.asset.state))return;const t=window.setTimeout(()=>void loadDetail().catch(e=>setError(e.message)),4000);return()=>window.clearTimeout(t)},[detail,loadDetail])
  async function run(action:()=>Promise<void>){setBusy(true);setError("");setMessage("");try{await action();await reload()}catch(e){setError(e instanceof Error?e.message:"Recording action failed")}finally{setBusy(false)}}
  async function upload(){if(!file||!selectedSession)return;await run(async()=>{
    const target=await api.post<{asset_id:string;upload:{url:string;method:string;headers:Record<string,string>}}>("/recordings/uploads",{session_id:selectedSession,filename:file.name,content_type:file.type||"video/mp4",bytes:file.size});setProgress(0)
    await new Promise<void>((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open(target.upload.method,target.upload.url);Object.entries(target.upload.headers).forEach(([k,v])=>xhr.setRequestHeader(k,v));xhr.upload.onprogress=e=>{if(e.lengthComputable)setProgress(Math.round(e.loaded/e.total*100))};xhr.onerror=()=>reject(new Error("Upload failed. Retry when your connection is available."));xhr.onload=()=>xhr.status>=200&&xhr.status<300?resolve():reject(new Error(`Storage rejected the upload (${xhr.status})`));xhr.send(file)})
    await api.post(`/recordings/assets/${target.asset_id}/finalize`,{});setAssetId(target.asset_id)
    const existing=rows.find(r=>r.session_id===selectedSession)
    if(!existing){const saved=await api.post<{recording:Recording}>("/recordings/attach",{session_id:selectedSession,asset_id:target.asset_id,provider_event_id:noticeId||undefined});setSelected(saved.recording.id)}
    await loadAssets();setMessage(existing?"Replacement uploaded. Refresh assets after processing, select the ready asset, then replace and review.":"Recording uploaded and queued for processing. You can leave this page and return to review it.")
  })}
  async function attach(){if(!assetId||!selectedSession)return;await run(async()=>{const existing=rows.find(r=>r.session_id===selectedSession)
    const saved=existing?await api.post<{recording:Recording}>(`/recordings/${existing.id}/replace`,{asset_id:assetId,expected_version:existing.version}):await api.post<{recording:Recording}>("/recordings/attach",{session_id:selectedSession,asset_id:assetId,provider_event_id:noticeId||undefined})
    setSelected(saved.recording.id);setPlayerKey(v=>v+1);if(selected===saved.recording.id)await loadDetail();setMessage("Recording attached as a draft. Review chapters before publishing.")
  })}
  return <section className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold">Class recordings</h2><p className="mt-1 text-sm text-muted-foreground">{author?(role==="Teacher"?"Upload the recording after class, review the transcript and chapters, then ask an administrator to publish it.":"Upload the recording after class, review the transcript and chapters, then publish to the batch."):"Revisit your batch’s classes and jump directly to a chapter."}</p></div><Button type="button" size="sm" variant="outline" onClick={()=>void reload()}>Refresh recordings</Button></div>
    {error&&<p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">{error}</p>}{message&&<p role="status" className="rounded-xl bg-success-soft p-3 text-sm text-success">{message}</p>}
    {!globalEnabled&&<p className="text-sm text-muted-foreground">Replay access is currently disabled by the academy.</p>}
    {author&&<details className="rounded-2xl border border-border bg-surface p-5"><summary className="cursor-pointer font-medium">Upload or attach a recording</summary><fieldset disabled={busy} className="mt-4 min-w-0 space-y-4">
      <ScheduleField label="Ended class">
        <CustomSelect
          value={selectedSession}
          placeholder="Select a class"
          onChange={(val) => {
            setSelectedSession(val)
            setAssetId("")
          }}
          options={sessions.map((s) => ({
            value: s.id,
            label: `${s.batch_name} · ${s.title} · ${new Date(s.starts_at).toLocaleDateString()}`,
          }))}
        />
      </ScheduleField>
      {!sessions.length&&<p className="text-sm text-muted-foreground">End a saved live session before uploading its replay.</p>}
      {role==="Admin"&&targetBatch&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={batchEnabled} onChange={e=>{const enabled=e.target.checked;void run(async()=>{await api.put(`/recordings/batches/${targetBatch}/settings`,{replay_enabled:enabled});setBatchEnabled(enabled);setMessage(enabled?"Batch replay access enabled.":"Batch replay access disabled.")})}}/>Enable replay access for this batch</label>}
      {role==="Admin"&&notices.length>0&&<ScheduleField label="Optional Zoom recording notice">
        <CustomSelect
          value={noticeId}
          placeholder="Manual upload"
          onChange={setNoticeId}
          options={[
            { value: "", label: "Manual upload" },
            ...notices.map((n) => ({
              value: n.id,
              label: `${n.title} · meeting ${n.meeting_id} · ${n.recording_start ? new Date(n.recording_start).toLocaleString() : "Time unavailable"}`,
            })),
          ]}
        />
        <span className="text-xs font-normal text-muted-foreground">Verify the session match. Notices do not download or publish recordings automatically.</span>
      </ScheduleField>}
      <div className="grid gap-1.5"><p className="text-sm font-medium">Recording file</p>
        {file ? (
          <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-2 px-3 py-3">
            <FileVideo className="h-5 w-5 shrink-0 text-primary-text" aria-hidden="true" />
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-foreground">{file.name}</p><p className="text-caption text-muted-foreground">{(file.size/(1024*1024)).toFixed(1)} MB</p></div>
            {!busy && <button type="button" aria-label="Remove file" className="rounded p-1 text-muted-foreground hover:text-foreground" onClick={()=>setFile(null)}><X className="h-4 w-4" /></button>}
          </div>
        ) : (
          <label
            onDragOver={e=>{e.preventDefault();setDragOver(true)}}
            onDragLeave={()=>setDragOver(false)}
            onDrop={e=>{e.preventDefault();setDragOver(false);const f=e.dataTransfer.files?.[0];if(f)setFile(f)}}
            className={cn("flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center transition-colors focus-within:border-primary", dragOver ? "border-primary bg-primary-soft/60" : "border-border-strong hover:border-primary-border hover:bg-primary-soft/40")}
          >
            <input type="file" accept="video/mp4,video/webm,video/quicktime" className="sr-only" onChange={e=>setFile(e.target.files?.[0]??null)} />
            <Upload className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
            <span className="text-sm font-medium text-foreground">Drop the video here or choose a file</span>
            <span className="text-caption text-muted-foreground">MP4, WebM or MOV</span>
          </label>
        )}
      </div>
      <Button type="button" disabled={!file||!selectedSession} onClick={()=>void upload()}>{busy?`Uploading ${progress}%…`:"Upload to processing"}</Button>
      <div className="border-t border-border pt-4"><div className="mb-3 flex items-center justify-between"><h4 className="text-sm font-medium">Existing media assets</h4><Button type="button" size="sm" variant="ghost" onClick={()=>void loadAssets().catch(e=>setError(e.message))}>Refresh assets</Button></div><ScheduleField label="Asset for this class">
        <CustomSelect
          value={assetId}
          placeholder="Select processed media"
          onChange={setAssetId}
          options={assets
            .filter((a) => !a.session_id || a.session_id === selectedSession)
            .map((a) => ({
              value: a.id,
              label: `${a.id.slice(0, 8)} · ${a.state}${a.error ? ` · ${a.error}` : ""}`,
            }))}
        />
      </ScheduleField><Button type="button" className="mt-3" variant="outline" disabled={!assetId||!selectedSession||(Boolean(rows.find(r=>r.session_id===selectedSession))&&assets.find(a=>a.id===assetId)?.state!=="ready")} onClick={()=>void attach()}>{rows.some(r=>r.session_id===selectedSession)?"Replace recording with this asset":"Attach recording draft"}</Button></div>
    </fieldset></details>}
    {loading?<p role="status" className="p-6 text-sm text-muted-foreground">Loading recordings…</p>:!rows.length?<p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{author?"No recordings yet. Upload a file from an ended class to begin.":"No released replays are available for your batches yet."}</p>:<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{rows.map(r=><button type="button" key={r.id} onClick={()=>{setSelected(r.id);setError("")}} className={`rounded-2xl border bg-surface p-4 text-left transition-colors ${selected===r.id?"border-primary-border":"border-border hover:bg-surface-2"}`}><p className="text-xs text-muted-foreground">{r.batch_name}</p><h3 className="mt-2 font-semibold">{r.title}</h3><p className="mt-3 text-xs text-muted-foreground">{author?`${r.status!=="Published"&&r.approval_state==="Pending"?"Awaiting approval":r.status} · ${r.processing_state}`:"Available replay"}{r.duration_seconds?` · ${Math.ceil(r.duration_seconds/60)} min`:""}</p>{r.processing_error&&author&&<p className="mt-2 text-xs text-danger">{r.processing_error}</p>}<p className="mt-2 text-xs text-muted-foreground">Access until {new Date(r.expires_at).toLocaleDateString()}</p></button>)}</div>}
    {selected&&<div className="rounded-2xl border border-border bg-surface p-5">
      <div className="mb-4 flex items-center justify-between gap-3"><h3 className="font-semibold">{detail?.recording.title??rows.find(r=>r.id===selected)?.title??"Recording"}</h3><Button type="button" size="sm" variant="ghost" onClick={()=>{setSelected("");setDetail(null)}}>Close</Button></div>
      {!author?<RecordingPlayer key={`${selected}:${playerKey}`} recordingId={selected}/>:!detail?<p role="status" className="text-sm text-muted-foreground">Loading recording review…</p>:<div className="space-y-5">
        <p className="rounded-xl bg-surface-2 p-3 text-sm">Processing: <strong>{detail.asset.state}</strong>{detail.asset.error&&` · ${detail.asset.error}`}</p>
        {detail.asset.state==="failed"&&<Button type="button" disabled={busy} onClick={()=>void run(async()=>{await api.post(`/recordings/assets/${detail.asset.id}/retry`,{});await loadDetail();setMessage("Processing retry queued.")})}>Retry processing</Button>}
        {detail.asset.state==="ready"&&<><RecordingPlayer key={`${selected}:${playerKey}`} recordingId={selected}/>
          <fieldset disabled={busy} className="min-w-0 space-y-4"><ScheduleField label="Recording title"><Input value={title} onChange={e=>setTitle(e.target.value)}/></ScheduleField><ScheduleField label="Summary"><textarea className="min-h-24 rounded-lg border border-border bg-surface p-3" value={summary} onChange={e=>setSummary(e.target.value)}/></ScheduleField>
          <p className="text-xs text-muted-foreground">Release and expiry times use your device timezone: {Intl.DateTimeFormat().resolvedOptions().timeZone}. The batch’s release delay and access period are enforced.</p>
          <div className="grid gap-3 sm:grid-cols-2"><ScheduleField label="Release at"><DateTimePicker value={release} onChange={setRelease} placeholder="Select release date & time" /></ScheduleField><ScheduleField label="Access expires at"><DateTimePicker value={expires} min={release || undefined} onChange={setExpires} placeholder="Select expiry date & time" /></ScheduleField></div>
          <div><h4 className="mb-3 text-sm font-semibold">Review chapters</h4><p className="mb-3 text-xs text-muted-foreground">Draft titles are derived from transcript segments. Review every title and timestamp before publishing. Times are seconds from the start.</p><div className="space-y-3">{chapters.map((c,i)=><div key={i} className="grid gap-2 rounded-xl bg-surface-2 p-3 sm:grid-cols-[1fr_100px_100px_auto]"><ScheduleField label={`Chapter ${i+1}`}><Input value={c.title} onChange={e=>setChapters(v=>v.map((x,j)=>j===i?{...x,title:e.target.value}:x))}/></ScheduleField><ScheduleField label="Start (s)"><Input type="number" min={0} placeholder="0" value={c.start_seconds} onChange={e=>setChapters(v=>v.map((x,j)=>j===i?{...x,start_seconds:e.target.value===""?Number.NaN:Number(e.target.value)}:x))}/></ScheduleField><ScheduleField label="End (s)"><Input type="number" min={1} placeholder="60" value={c.end_seconds} onChange={e=>setChapters(v=>v.map((x,j)=>j===i?{...x,end_seconds:e.target.value===""?Number.NaN:Number(e.target.value)}:x))}/></ScheduleField><Button type="button" className="self-end" size="sm" variant="ghost" aria-label={`Remove chapter ${i+1}`} onClick={()=>setChapters(v=>v.filter((_,j)=>i!==j))}>Remove</Button></div>)}</div><Button type="button" className="mt-3" variant="outline" size="sm" onClick={()=>setChapters(v=>{const last=v[v.length-1],duration=detail.asset.duration_seconds??1;if(!last)return[{title:"Full session",start_seconds:0,end_seconds:duration}];const split=Math.floor((last.start_seconds+last.end_seconds)/2);if(split<=last.start_seconds)return v;return[...v.slice(0,-1),{...last,end_seconds:split},{title:`Chapter ${v.length+1}`,start_seconds:split,end_seconds:last.end_seconds}]})}>Add chapter</Button></div>
          {role==="Teacher"&&detail.recording.status!=="Published"&&detail.approval?.state==="Rejected"&&<p role="status" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">An administrator declined your last publish request{detail.approval.decision_note?`: ${detail.approval.decision_note}`:"."} Make your changes, save, and ask again.</p>}{detail.approval?.state==="Pending"&&detail.approval.target_version===detail.recording.version&&<p role="status" className="rounded-xl bg-warning-soft p-3 text-sm text-warning">{role==="Teacher"?"Waiting for an administrator to approve this version. Learners can't see it yet; you will be notified when it is reviewed.":"A teacher asked to publish this version. Publishing it approves their request."}{detail.approval.note&&<span className="mt-1 block text-foreground">Note: {detail.approval.note}</span>}</p>}{role==="Teacher"&&detail.recording.status!=="Published"&&!(detail.approval?.state==="Pending"&&detail.approval.target_version===detail.recording.version)&&<ScheduleField label="Note for the reviewer (optional)"><textarea className="min-h-16 rounded-lg border border-border bg-surface p-3 text-sm" maxLength={1000} value={requestNote} disabled={busy} onChange={e=>setRequestNote(e.target.value)} placeholder="Anything the administrator should know before publishing"/></ScheduleField>}<div className="flex flex-wrap gap-2"><Button type="button" onClick={()=>void run(async()=>{if(chapters.some(c=>!Number.isFinite(c.start_seconds)||!Number.isFinite(c.end_seconds)||c.start_seconds<0||c.end_seconds<1))throw new Error("Enter valid start and end seconds for every chapter.");await api.patch(`/recordings/${selected}`,{expected_version:detail.recording.version,title,summary,release_at:release===local(detail.recording.release_at)?detail.recording.release_at:new Date(release).toISOString(),expires_at:expires===local(detail.recording.expires_at)?detail.recording.expires_at:new Date(expires).toISOString(),chapters});await loadDetail();setPlayerKey(v=>v+1);setMessage(role==="Teacher"?"Review saved as a draft. Request publish when ready.":"Review saved as a draft. Publish when ready.")})}>Save review</Button>{role==="Teacher"&&detail.recording.status!=="Published"?(detail.approval?.state==="Pending"&&detail.approval.target_version===detail.recording.version?<Button type="button" variant="ghost" onClick={()=>void run(async()=>{await api.post(`/approvals/${detail.approval!.id}/withdraw`,{});await loadDetail();setMessage("Request withdrawn. The recording stays a draft.")})}>Withdraw request</Button>:<Button type="button" variant="outline" onClick={()=>void run(async()=>{if(title!==detail.recording.title||summary!==detail.recording.summary||release!==local(detail.recording.release_at)||expires!==local(detail.recording.expires_at)||JSON.stringify(chapters.map(c=>({title:c.title,start_seconds:c.start_seconds,end_seconds:c.end_seconds})))!==JSON.stringify(detail.chapters.map(c=>({title:c.title,start_seconds:c.start_seconds,end_seconds:c.end_seconds}))))throw new Error("Save your review before asking to publish.");const r=await api.post<{approval:Approval|null}>(`/recordings/${selected}/publish`,{expected_version:detail.recording.version,publish:true,note:requestNote.trim()||undefined});await loadDetail();setRequestNote("");setMessage(r.approval?"Sent for approval. An administrator will review it and you will get a notification.":"This recording is already published.")})}>Request publish</Button>):<Button type="button" variant="outline" onClick={()=>void run(async()=>{const dirty=title!==detail.recording.title||summary!==detail.recording.summary||release!==local(detail.recording.release_at)||expires!==local(detail.recording.expires_at)||JSON.stringify(chapters.map(c=>({title:c.title,start_seconds:c.start_seconds,end_seconds:c.end_seconds})))!==JSON.stringify(detail.chapters.map(c=>({title:c.title,start_seconds:c.start_seconds,end_seconds:c.end_seconds})));if(dirty)throw new Error("Save your review before publishing.");await api.post(`/recordings/${selected}/publish`,{expected_version:detail.recording.version,publish:detail.recording.status!=="Published"});await loadDetail();setMessage(detail.recording.status==="Published"?"Replay unpublished.":"Replay published with its saved release and expiry window.")})}>{detail.recording.status==="Published"?"Unpublish":"Publish replay"}</Button>}</div>
          <p className="text-xs text-muted-foreground">{role==="Teacher"?"An administrator approves each publish. Saving an edit returns a published recording to Draft and cancels a waiting request. Earlier versions remain in history.":"Saving an edit returns a published recording to Draft until you publish it again. Earlier versions remain in history."}</p>
          </fieldset>
          <details><summary className="cursor-pointer text-sm font-medium">Transcript</summary><div className="mt-3 max-h-72 space-y-3 overflow-auto text-sm text-muted-foreground">{detail.asset.transcript?.length?detail.asset.transcript.map((s,i)=><p key={i}><span className="mr-2 font-mono text-xs">{Math.floor(s.start/60)}:{String(Math.floor(s.start)%60).padStart(2,"0")}</span>{s.text}</p>):<p>No speech segments were detected by the completed transcription job.</p>}</div></details>
        </>}
        <Button type="button" size="sm" variant="ghost" onClick={()=>void run(async()=>{const r=await api.get<{revisions:typeof history}>(`/recordings/${selected}/history`,{bypassCache:true});setHistory(r.revisions)})}>View version history</Button>{history.length>0&&<div className="space-y-2 text-xs text-muted-foreground">{history.map(r=><p key={r.version}>Version {r.version} · {r.snapshot.title} · {r.snapshot.status} · {new Date(r.created_at).toLocaleString()}</p>)}</div>}
      </div>}
    </div>}
  </section>
}
