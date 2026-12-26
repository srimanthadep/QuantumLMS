import assert from "node:assert/strict"
import { test } from "node:test"
import { createLogoNetwork } from "../src/pages/auth/logoNetwork"

test("the sign-in page's network learns the logo", () => {
  const net = createLogoNetwork()
  for (let i = 0; i < 500; i++) net.train()
  let right = 0, all = 0
  for (let x = -1.8; x < 1.8; x += 0.05) for (let y = -1; y < 1; y += 0.05) {
    all++
    if (net.predict(x, y) > 0.5 === net.onLogo(x, y)) right++
  }
  assert.ok(right / all > 0.95, `${right} of ${all}`)
})
