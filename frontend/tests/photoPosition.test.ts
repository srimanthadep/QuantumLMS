import assert from "node:assert/strict"
import { test } from "node:test"
import { keepInside, viewSide } from "../src/pages/student/photoPosition"

test("a moved or zoomed photo never shows an empty edge", () => {
  // A tall phone photo only moves up and down until it is zoomed in.
  assert.deepEqual(keepInside({ x: 0, y: 0, zoom: 1 }, 3000, 4000), { x: 1500, y: 1500, zoom: 1 })
  assert.deepEqual(keepInside({ x: 9999, y: 9999, zoom: 2 }, 3000, 4000), { x: 2250, y: 3250, zoom: 2 })
  // Zooming back out pulls the square in from the corner.
  assert.deepEqual(keepInside({ x: 2250, y: 3250, zoom: 0.5 }, 3000, 4000), { x: 1500, y: 2500, zoom: 1 })
  assert.equal(viewSide(4000, 3000, 2), 1500)
})
