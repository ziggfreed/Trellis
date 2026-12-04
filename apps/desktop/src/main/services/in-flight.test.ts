/** Tests for InFlight: identical read requests share one answer while running. */
import { describe, expect, it, vi } from 'vitest'
import { InFlight, isReadChannel } from './in-flight'

describe('isReadChannel', () => {
  it.each([
    ['repo:getStatus', true],
    ['repo:getLog', true],
    ['repo:listFiles', true],
    ['repo:findCommits', true],
    ['repo:readFileAt', true],
    ['settings:get', true],
    ['repo:stage', false],
    ['repo:discard', false],
    ['settings:set', false],
    ['repo:getaway', false],
  ] as const)('%s -> %s', (channel, read) => {
    expect(isReadChannel(channel)).toBe(read)
  })
})

describe('InFlight', () => {
  /** A task whose runs finish when the test says so. */
  function controllable() {
    const finishers: ((value: string) => void)[] = []
    const task = vi.fn(() => new Promise<string>((resolve) => finishers.push(resolve)))
    const finish = async (index: number, value: string) => {
      finishers[index]!(value)
      await new Promise((resolve) => setImmediate(resolve))
    }
    return { task, finish }
  }

  it('runs a repeat once more after the running request, shared by every repeat meanwhile', async () => {
    const inFlight = new InFlight()
    const { task, finish } = controllable()
    const first = inFlight.run('repo:getStatus', ['/r'], task)
    const second = inFlight.run('repo:getStatus', ['/r'], task)
    const third = inFlight.run('repo:getStatus', ['/r'], task)
    expect(task).toHaveBeenCalledTimes(1) // never two at once
    await finish(0, 'before the change')
    expect(await first).toBe('before the change')
    expect(task).toHaveBeenCalledTimes(2)
    await finish(1, 'after the change')
    // The repeats get the newer answer, not the one that started before them.
    expect(await second).toBe('after the change')
    expect(await third).toBe('after the change')
    expect(task).toHaveBeenCalledTimes(2)

    // All done: a new request runs straight away.
    void inFlight.run('repo:getStatus', ['/r'], task)
    expect(task).toHaveBeenCalledTimes(3)
  })

  it('keeps different arguments apart', () => {
    const inFlight = new InFlight()
    const task = vi.fn(() => new Promise(() => {}))
    void inFlight.run('repo:getStatus', ['/a'], task)
    void inFlight.run('repo:getStatus', ['/b'], task)
    void inFlight.run('repo:getRefs', ['/a'], task)
    expect(task).toHaveBeenCalledTimes(3)
  })

  it('runs the repeat even if the earlier run failed', async () => {
    const inFlight = new InFlight()
    const task = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('nope'))
      .mockResolvedValueOnce('ok')
    const a = inFlight.run('repo:getStatus', ['/r'], task)
    const b = inFlight.run('repo:getStatus', ['/r'], task)
    await expect(a).rejects.toThrow('nope')
    expect(await b).toBe('ok')
  })
})
