import assert from "node:assert/strict"
import { test } from "node:test"
import { averageOf, learnerStatus, nextSession, riskReasons } from "../src/pages/teacher/teacherUtils"
import type { LiveSessionItem } from "../src/types"

const NOW = Date.parse("2030-03-04T10:00:00Z")
const session = (id: string, day: string, status: LiveSessionItem["status"] = "Upcoming") =>
  ({ id, scheduledDate: day, startTime: "09:00", endTime: "10:30", endsAt: `${day}T10:30:00Z`, status }) as LiveSessionItem

test("up next skips a class nobody closed, and a live class comes first", () => {
  const old = session("old", "2030-02-13")
  const today = session("today", "2030-03-04")
  const later = session("later", "2030-03-09")
  assert.equal(nextSession([later, old, today], NOW)?.id, "today")
  assert.equal(nextSession([old], NOW), undefined)
  assert.equal(nextSession([today, session("cancelled", "2030-03-04", "Cancelled"), session("live", "2030-03-05", "Live Now")], NOW)?.id, "live")
})

test("a learner with nothing measured is on track, not failing", () => {
  assert.equal(learnerStatus(null, null), "On Track")
  assert.equal(learnerStatus(79, 95), "Needs Attention")
  assert.equal(learnerStatus(null, 90), "Excelling")
  assert.deepEqual(riskReasons({ attendance: null, average: null, pendingAssignments: 0 }), [])
  assert.equal(riskReasons({ attendance: 50, average: 60, pendingAssignments: 2 }).length, 3)
  assert.equal(averageOf([null, 80, 91]), 86)
  assert.equal(averageOf([null]), null)
})
