import { apiWebSocketUrl } from "./api"
import { accessToken } from "./auth"
import { onSessionReset, sessionGeneration } from "./sessionBoundary"
import { useEffect, useRef, useState } from "react"

type MessageListener = (event: string, payload: any, sender?: any) => void

class WebSocketClient {
  private socket: WebSocket | null = null
  private listeners = new Map<string, Set<MessageListener>>()
  private statusListeners = new Set<(status: "connected" | "connecting" | "disconnected") => void>()
  private status: "connected" | "connecting" | "disconnected" = "disconnected"
  private reconnectTimeout: any = null
  private heartbeatInterval: any = null
  private tokenInterval: any = null
  private sentToken: string | null = null
  private retryCount = 0
  private seenEvents = new Set<string>()

  constructor() {
    // Connect lazily on first channel subscription instead of immediately on module import
  }

  public disconnect() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout)
      this.reconnectTimeout = null
    }
    this.stopHeartbeat()
    if (this.socket) {
      this.socket.onclose = null
      this.socket.onerror = null
      this.socket.close()
      this.socket = null
    }
    this.setStatus("disconnected")
  }

  private getUrl(): string {
    return apiWebSocketUrl()
  }

  private setStatus(newStatus: "connected" | "connecting" | "disconnected") {
    if (this.status === newStatus) return
    this.status = newStatus
    for (const cb of this.statusListeners) {
      try {
        cb(newStatus)
      } catch {
        // Ignored
      }
    }
  }

  public getStatus() {
    return this.status
  }

  public async connect() {
    const generation = sessionGeneration()
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return
    }

    this.setStatus("connecting")
    try {
      const token = await accessToken()
      if (!token || generation !== sessionGeneration() || this.socket) { this.setStatus("disconnected"); return }
      const socket = new WebSocket(this.getUrl(), ["qlms", `bearer.${token}`])
      this.socket = socket
      this.sentToken = token

      this.socket.onopen = () => {
        this.setStatus("connected")
        this.retryCount = 0

        // Re-subscribe to all active channels
        for (const channel of this.listeners.keys()) {
          this.sendRaw({ action: "subscribe", channel })
        }

        // Start heartbeat ping
        this.startHeartbeat()
      }

      this.socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data)
          if (msg.channel && msg.event) {
            if (msg.event_id && this.seenEvents.has(msg.event_id)) return
            if (msg.event_id) this.seenEvents.add(msg.event_id)
            if (this.seenEvents.size > 2000) this.seenEvents.delete(this.seenEvents.values().next().value!)
            const subs = this.listeners.get(msg.channel)
            if (subs) {
              for (const listener of subs) {
                listener(msg.event, msg.payload, msg.sender)
              }
            }
          }
        } catch {
          // Handshake or non-JSON message
        }
      }

      this.socket.onclose = () => {
        // Forget the closed socket, or connect() and subscribe() would treat it as live and never reconnect.
        if (this.socket === socket) this.socket = null
        this.setStatus("disconnected")
        this.stopHeartbeat()
        this.scheduleReconnect()
      }

      this.socket.onerror = () => {
        this.setStatus("disconnected")
        this.socket?.close()
      }
    } catch {
      this.setStatus("disconnected")
      this.scheduleReconnect()
    }
  }

  private startHeartbeat() {
    this.stopHeartbeat()
    this.heartbeatInterval = setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.sendRaw({ action: "ping" })
      }
    }, 25_000)
    // The server re-checks the socket's token, so pass each renewed one along.
    this.tokenInterval = setInterval(() => {
      void accessToken().then((token) => {
        if (!token || token === this.sentToken || this.socket?.readyState !== WebSocket.OPEN) return
        this.sentToken = token
        this.sendRaw({ action: "auth", token })
      }, () => undefined) // Offline: try again on the next tick.
    }, 5_000)
  }

  private stopHeartbeat() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval)
      this.heartbeatInterval = null
    }
    clearInterval(this.tokenInterval)
    this.tokenInterval = null
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout || this.listeners.size === 0) return
    const delay = Math.min(1000 * Math.pow(1.5, this.retryCount), 10_000)
    this.retryCount++
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null
      if (this.listeners.size > 0) this.connect()
    }, delay)
  }

  private sendRaw(data: unknown) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(data))
    }
  }

  public subscribe(channel: string, listener: MessageListener): () => void {
    if (typeof window !== "undefined" && !this.socket) {
      this.connect()
    }
    if (!this.listeners.has(channel)) {
      this.listeners.set(channel, new Set())
      this.sendRaw({ action: "subscribe", channel })
    }
    this.listeners.get(channel)!.add(listener)

    return () => {
      const subs = this.listeners.get(channel)
      if (subs) {
        subs.delete(listener)
        if (subs.size === 0) {
          this.listeners.delete(channel)
          this.sendRaw({ action: "unsubscribe", channel })
          if (this.listeners.size === 0) {
            this.disconnect()
          }
        }
      }
    }
  }

  public publish(channel: string, event: string, payload?: any, sender?: any) {
    this.sendRaw({
      action: "publish",
      channel,
      event,
      payload,
      sender,
    })
  }

  public onStatusChange(callback: (status: "connected" | "connecting" | "disconnected") => void): () => void {
    this.statusListeners.add(callback)
    callback(this.status)
    return () => {
      this.statusListeners.delete(callback)
    }
  }
}

export const ws = new WebSocketClient()
onSessionReset(() => ws.disconnect())

/**
 * React hook to subscribe to real-time events on a channel.
 */
export function useChannel(channel: string | null | undefined, onEvent: MessageListener) {
  const handlerRef = useRef(onEvent)
  handlerRef.current = onEvent

  useEffect(() => {
    if (!channel) return
    const unsubscribe = ws.subscribe(channel, (event, payload, sender) => {
      handlerRef.current(event, payload, sender)
    })
    return () => unsubscribe()
  }, [channel])
}

/**
 * React hook for live WebSocket connection status.
 */
export function useWsStatus() {
  const [status, setStatus] = useState<"connected" | "connecting" | "disconnected">(ws.getStatus())

  useEffect(() => {
    return ws.onStatusChange(setStatus)
  }, [])

  return status
}
