import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain script without types
import * as edge from '../../scripts/lib/edge-functions.mjs'

const { lastLogLines, readFunctionAnswer, startEdgeFunctions } = edge

class FakeServe extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
}

type Answer = 'ready' | 'broken' | 'waiting'

/** A clock that only moves when the script waits. */
function setUp(answerAt: (seconds: number, attempt: number) => Answer) {
  let time = 0
  const started: FakeServe[] = []
  let startedAt = 0
  const calls = {
    stop: vi.fn(),
    removeContainer: vi.fn(() => false),
    onWaiting: vi.fn(),
    onRetry: vi.fn(),
  }
  return {
    started,
    calls,
    options: {
      ...calls,
      now: () => time,
      sleep: async (ms: number) => {
        time += ms
      },
      spawnServe: () => {
        const proc = new FakeServe()
        started.push(proc)
        startedAt = time
        return proc
      },
      ask: async () => answerAt((time - startedAt) / 1000, started.length),
    },
  }
}

describe('starting the Edge Functions for pnpm try', () => {
  it('waits for a slow computer well past 30 seconds', async () => {
    const t = setUp((s) => (s > 70 ? 'ready' : 'waiting'))
    const result = await startEdgeFunctions(t.options)
    expect(result).toEqual({ ok: true, proc: t.started[0] })
    expect(t.started).toHaveLength(1)
    expect(t.calls.onWaiting).toHaveBeenCalled()
    expect(t.calls.stop).not.toHaveBeenCalled()
  })

  it('starts again when the first one ends by itself', async () => {
    const t = setUp((s, attempt) => {
      if (attempt === 1 && s > 2) t.started[0].emit('exit', 0)
      return attempt === 2 ? 'ready' : 'waiting'
    })
    const result = await startEdgeFunctions(t.options)
    expect(result.proc).toBe(t.started[1])
    expect(t.calls.onRetry).toHaveBeenCalledWith('ended')
  })

  it('gives the reason and the last lines when it never starts', async () => {
    const t = setUp((s) => {
      const proc = t.started.at(-1)!
      if (s === 0) proc.stderr.emit('data', 'first\nport is taken\n')
      proc.emit('exit', 1)
      return 'waiting'
    })
    const result = await startEdgeFunctions(t.options)
    expect(result).toEqual({
      ok: false,
      failure: 'ended',
      logLines: ['first', 'port is taken'],
    })
    expect(t.started).toHaveLength(3)
    expect(t.calls.stop).toHaveBeenCalledTimes(3)
  })

  it('does not take a function that cannot load for a started one', async () => {
    const t = setUp(() => 'broken')
    const result = await startEdgeFunctions(t.options)
    expect(result.failure).toBe('broken')
  })

  it('reads the answers of the gateway and the runtime', () => {
    expect(readFunctionAnswer(200, 'ok')).toBe('ready')
    expect(readFunctionAnswer(401, '')).toBe('ready')
    expect(readFunctionAnswer(503, '{"code":"BOOT_ERROR"}')).toBe('broken')
    expect(readFunctionAnswer(503, 'name resolution failed')).toBe('waiting')
    expect(readFunctionAnswer(502, '')).toBe('waiting')
  })

  it('keeps only the last lines', () => {
    expect(lastLogLines('a\r\n\r\nb\nc\n', 2)).toEqual(['b', 'c'])
  })
})
