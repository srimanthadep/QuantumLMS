/** Half the thickness of the logo's ribbon, on a loop that runs from -1 to 1. */
const RIBBON = 0.13
const LOOP = Array.from({ length: 160 }, (_, i) => {
  const t = (i / 160) * Math.PI * 2
  return [Math.cos(t), 0.5 * Math.sin(2 * t)]
})
const onLogo = (x: number, y: number) => LOOP.some(([a, b]) => (x - a) ** 2 + (y - b) ** 2 < RIBBON ** 2)

/** What the network sees of a point. The waves let so few neurons draw a clean edge. */
const features = (x: number, y: number) => [x, y, x * x, y * y, x * y, Math.sin(3 * x), Math.cos(3 * x), Math.sin(4 * y), Math.cos(4 * y)]
const LAYERS = [9, 24, 16, 1]
const BATCH = 96

/** A small neural network that learns which points lie on the school's infinity logo, from examples alone. */
export function createLogoNetwork() {
  // Each neuron's weights, with its bias last, followed by Adam's two running averages.
  const layers = LAYERS.slice(1).map((outputs, l) => {
    const inputs = LAYERS[l], size = (inputs + 1) * outputs
    const w = Float32Array.from({ length: size }, () => (Math.random() * 2 - 1) * Math.sqrt(3 / inputs))
    return { inputs, outputs, w, grad: new Float32Array(size), m: new Float32Array(size), v: new Float32Array(size) }
  })
  const values = LAYERS.map((n) => new Float32Array(n))
  const errors = LAYERS.map((n) => new Float32Array(n))
  let steps = 0

  /** How sure the network is, from 0 to 1, that a point is on the logo. */
  function predict(x: number, y: number) {
    values[0].set(features(x, y))
    layers.forEach(({ inputs, outputs, w }, l) => {
      const from = values[l], to = values[l + 1], last = l === layers.length - 1
      for (let o = 0; o < outputs; o++) {
        const at = o * (inputs + 1)
        let sum = w[at + inputs]
        for (let i = 0; i < inputs; i++) sum += w[at + i] * from[i]
        to[o] = last ? 1 / (1 + Math.exp(-sum)) : Math.tanh(sum)
      }
    })
    return values[layers.length][0]
  }

  /** Learns from one batch of random points, and returns the share it had right beforehand. */
  function train() {
    let right = 0
    for (let n = 0; n < BATCH; n++) {
      // Half the examples come from around the logo, where the edge has to be learned.
      const near = LOOP[Math.floor(Math.random() * LOOP.length)], wide = n % 2
      const x = wide ? Math.random() * 3.6 - 1.8 : near[0] + (Math.random() - 0.5) * 0.7
      const y = wide ? Math.random() * 3.2 - 1.6 : near[1] + (Math.random() - 0.5) * 0.7
      const target = onLogo(x, y) ? 1 : 0, guess = predict(x, y)
      if (guess > 0.5 === (target === 1)) right++
      errors[layers.length][0] = (guess - target) / BATCH
      for (let l = layers.length - 1; l >= 0; l--) {
        const { inputs, outputs, w, grad } = layers[l], from = values[l], back = errors[l].fill(0)
        for (let o = 0; o < outputs; o++) {
          const at = o * (inputs + 1), e = errors[l + 1][o]
          for (let i = 0; i < inputs; i++) {
            grad[at + i] += e * from[i]
            back[i] += e * w[at + i]
          }
          grad[at + inputs] += e
        }
        if (l) for (let i = 0; i < inputs; i++) back[i] *= 1 - from[i] ** 2
      }
    }
    steps++
    const rate = 0.02 / (1 + steps / 700), a = 1 - 0.9 ** steps, b = 1 - 0.999 ** steps
    for (const { w, grad, m, v } of layers) {
      for (let i = 0; i < w.length; i++) {
        m[i] = 0.9 * m[i] + 0.1 * grad[i]
        v[i] = 0.999 * v[i] + 0.001 * grad[i] ** 2
        w[i] -= (rate * (m[i] / a)) / (Math.sqrt(v[i] / b) + 1e-7)
        grad[i] = 0
      }
    }
    return right / BATCH
  }

  return { train, predict, onLogo }
}
