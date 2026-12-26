import { DataPacket_Kind, RoomServiceClient } from "livekit-server-sdk"
import type { AppContext } from "../context.js"
import { AppError } from "../errors.js"

export const roomName = (sessionId: string) => `qlive-${sessionId}`

export const notConfigured = () => new AppError(503, "quantumlive_unavailable", "QuantumLive isn't set up on this server yet. Ask an administrator to configure the live server.")

export function livekit(ctx: AppContext) {
  const { LIVEKIT_URL: url, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = ctx.config
  if (!url || !key || !secret) throw notConfigured()
  return { url, key, secret, rooms: new RoomServiceClient(url.replace(/^ws/, "http"), key, secret) }
}

/** Disconnects everyone from a QuantumLive class. Ending or cancelling a class from anywhere must close its room, or people stay in a class nobody can rejoin. */
export async function closeRoom(ctx: AppContext, sessionId: string) {
  const { LIVEKIT_URL: url, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = ctx.config
  if (!url || !key || !secret) return
  try { await livekit(ctx).rooms.deleteRoom(roomName(sessionId)) } catch { /* nobody was in the room */ }
}

/**
 * Tells people in the class about something the API saved. Browsers accept these only when they carry no sender, which
 * nobody in the room can fake. Losing one is harmless: browsers load the saved state again when they reconnect.
 */
export async function broadcast(ctx: AppContext, sessionId: string, event: { type: string } & Record<string, unknown>, to: string[] = []) {
  try {
    await livekit(ctx).rooms.sendData(roomName(sessionId), new TextEncoder().encode(JSON.stringify(event)), DataPacket_Kind.RELIABLE, { topic: "qlive", destinationIdentities: to })
  } catch { /* nobody is in the room */ }
}
