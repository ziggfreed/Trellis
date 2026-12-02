import { describe, expect, it } from 'vitest'
import { trackWrite, writesSettled } from './pending-writes'

/** A promise with its resolve/reject exposed. */
function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('trackWrite / writesSettled', () => {
  it('waits for running writes in that repository only', async () => {
    const write = deferred()
    void trackWrite('/repo', write.promise)
    let settled = false
    const waiting = writesSettled('/repo').then(() => (settled = true))
    await writesSettled('/other') // a different repository doesn't wait
    await Promise.resolve()
    expect(settled).toBe(false)
    write.resolve()
    await waiting
    expect(settled).toBe(true)
  })

  it('also waits for writes started while waiting, and for failed ones', async () => {
    const first = deferred()
    const second = deferred()
    void trackWrite('/repo', first.promise).catch(() => {})
    const waiting = writesSettled('/repo')
    void trackWrite('/repo', second.promise)
    first.reject(new Error('git failed'))
    await Promise.resolve()
    second.resolve()
    await expect(waiting).resolves.toBeUndefined()
  })

  it('returns straight away when nothing is running', async () => {
    await expect(writesSettled('/idle')).resolves.toBeUndefined()
  })
})
