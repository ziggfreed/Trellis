/** Tests for RestartPolicy: backing off, giving up, and starting over. */
import { describe, expect, it } from 'vitest'
import {
  FIRST_DELAY_MS,
  MAX_DELAY_MS,
  MAX_RESTARTS,
  RestartPolicy,
  STABLE_MS,
} from './restart-policy'

function setup() {
  let time = 0
  const policy = new RestartPolicy(() => time)
  return { policy, advance: (ms: number) => (time += ms) }
}

describe('RestartPolicy', () => {
  it('waits longer after each exit in a row, then gives up', () => {
    const { policy, advance } = setup()
    const delays: (number | null)[] = []
    for (let i = 0; i <= MAX_RESTARTS; i++) {
      policy.started()
      advance(100) // dies straight away
      const delay = policy.exited()
      delays.push(delay)
      if (delay) advance(delay)
    }
    expect(delays.slice(0, 4)).toEqual([
      FIRST_DELAY_MS,
      FIRST_DELAY_MS * 2,
      FIRST_DELAY_MS * 4,
      FIRST_DELAY_MS * 8,
    ])
    expect(Math.max(...delays.filter((d) => d !== null))).toBeLessThanOrEqual(MAX_DELAY_MS)
    expect(delays.at(-1)).toBeNull()
  })

  it('treats a process that ran for a while as healthy', () => {
    const { policy, advance } = setup()
    policy.started()
    advance(100)
    policy.exited()
    policy.started()
    advance(100)
    expect(policy.exited()).toBe(FIRST_DELAY_MS * 2)
    policy.started()
    advance(STABLE_MS)
    expect(policy.exited()).toBe(FIRST_DELAY_MS)
  })

  it('starts over after a reset', () => {
    const { policy, advance } = setup()
    for (let i = 0; i < MAX_RESTARTS; i++) {
      policy.started()
      advance(100)
      policy.exited()
    }
    policy.reset()
    policy.started()
    advance(100)
    expect(policy.exited()).toBe(FIRST_DELAY_MS)
  })
})
