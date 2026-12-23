import assert from "node:assert/strict"
import test from "node:test"
import { formatDateTime, formatTime, formatTimeRange, fromZoneInput, inZone, toZoneInput, zoneLabel } from "../src/lib/utils"

// 10:00 AM in India. The viewer's own zone must never matter, so the whole file is about explicit instants.
const at = "2026-12-03T04:30:00.000Z"

test("times read in the class's zone, IST unless it has another, and say which", () => {
  assert.equal(formatTime(at), "10:00 AM IST")
  assert.equal(formatTime(at, "Not/AZone"), "10:00 AM IST")
  assert.equal(formatTime("2026-12-03 04:30:00+00"), "10:00 AM IST")
  assert.match(formatTime(at, "UTC"), /^4:30 AM UTC$/)
  assert.equal(formatTimeRange(at, "2026-12-03T06:00:00Z"), "10:00 AM – 11:30 AM IST")
  assert.equal(formatDateTime(at), "3 Dec 2026, 10:00 AM IST")
  assert.equal(formatDateTime("2026-12-03T20:00:00Z"), "4 Dec 2026, 1:30 AM IST")
  assert.equal(formatDateTime(null), "")
  assert.equal(formatDateTime("nonsense"), "")
  assert.equal(zoneLabel(), "IST")
})

test("date-time fields round-trip through the zone, across a clock change too", () => {
  assert.equal(toZoneInput(at), "2026-12-03T10:00")
  assert.equal(fromZoneInput("2026-12-03T10:00"), at)
  assert.equal(inZone(at).getHours(), 10)
  // New York: UTC-4 in summer, UTC-5 in winter; clocks went back on 1 Nov 2026.
  assert.equal(fromZoneInput("2026-10-31T09:00", "America/New_York"), "2026-10-31T13:00:00.000Z")
  assert.equal(fromZoneInput("2026-11-01T09:00", "America/New_York"), "2026-11-01T14:00:00.000Z")
  assert.equal(toZoneInput(""), "")
})
