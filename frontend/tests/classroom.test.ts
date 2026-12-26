import assert from "node:assert/strict"
import { test } from "node:test"
import { applyEvent, type ClassState } from "../src/pages/live/classState"

const empty: ClassState = { messages: [], polls: [], board: "off", strokes: [], waiting_room: false, can_share_files: true }
const poll = { id: "p", question: "Which?", options: ["a", "b"], closed: false, counts: [0, 1] }

test("a message that arrives twice shows once", () => {
  const message = { id: "m", at: "", kind: "text" as const, body: "Hi", from: { id: "u", name: "U" }, to: null }
  const once = applyEvent(empty, { type: "message", message })
  assert.equal(applyEvent(once, { type: "message", message }).messages.length, 1)
})

test("new poll counts keep your own answer", () => {
  const voted = applyEvent(empty, { type: "poll", poll: { ...poll, mine: 1 } })
  const next = applyEvent(voted, { type: "poll", poll: { ...poll, counts: [1, 1] } })
  assert.deepEqual([next.polls[0].mine, next.polls[0].counts], [1, [1, 1]])
})

test("a settings change leaves the settings it doesn't mention", () => {
  const next = applyEvent({ ...empty, waiting_room: true }, { type: "settings", board: "everyone" })
  assert.deepEqual([next.waiting_room, next.board, next.can_share_files], [true, "everyone", true])
})
