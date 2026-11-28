import { api } from "@/lib/api"
import { uploadTracker } from "@/lib/uploadTracker"

/**
 * Sends a video straight to storage for a course lesson and queues it for processing. The uploads tray follows it from
 * the first byte, so the caller's window can close; once processed, the worker attaches it to the lesson by itself.
 */
export async function uploadLessonVideo(input: { courseId: string; lessonId: string; file: File; onProgress?: (percent: number) => void }) {
  const { courseId, lessonId, file, onProgress } = input
  const data = await api.post<{ asset: { id: string }; upload: { url: string; method: string; headers: Record<string, string> } }>("/admin/media/uploads", {
    courseId,
    filename: file.name,
    contentType: file.type || "video/mp4",
    bytes: file.size,
    lessonId,
  })
  const tracked = uploadTracker.add({ name: file.name, assetId: data.asset.id })
  try {
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open(data.upload.method, data.upload.url)
      Object.entries(data.upload.headers).forEach(([name, value]) => xhr.setRequestHeader(name, value))
      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable) return
        const percent = Math.round((event.loaded / event.total) * 100)
        onProgress?.(percent)
        uploadTracker.update(tracked, { percent })
      }
      xhr.onerror = () => reject(new Error("Upload failed. Check the connection and storage CORS settings."))
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload rejected (${xhr.status})`)))
      xhr.send(file)
    })
    await api.post(`/admin/media/${data.asset.id}/finalize`, {})
    uploadTracker.update(tracked, { phase: "queued", percent: 100 })
  } catch (e) {
    uploadTracker.update(tracked, { phase: "failed", error: e instanceof Error ? e.message : "Upload failed" })
    throw e
  }
  return data.asset.id
}
