import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui"
import SessionScheduleForm from "@/components/live/SessionScheduleForm"
export default function ScheduleSessionDialog({ open, onOpenChange, defaultCourseId }: { open: boolean; onOpenChange: (open: boolean) => void; defaultCourseId?: string }) {
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto"><DialogHeader><DialogTitle>Schedule a class</DialogTitle><DialogDescription>Classes are saved to an assigned batch and its timezone.</DialogDescription></DialogHeader><SessionScheduleForm courseId={defaultCourseId} onSaved={() => onOpenChange(false)} /></DialogContent></Dialog>
}
