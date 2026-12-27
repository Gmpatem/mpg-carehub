/**
 * Starts the local Edge Functions for `pnpm try` and says why when they do not
 * start. Everything that touches Docker or the network is passed in, so the
 * waiting and retrying can be tested without either.
 */

const LOG_LINES_SHOWN = 12

export function lastLogLines(logs, count = LOG_LINES_SHOWN) {
  return logs
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(-count)
}

/**
 * What one answer from the function's address means:
 * - ready: the function itself answered
 * - broken: the runtime is up, but the function cannot load
 * - waiting: nothing yet, or only the gateway in front of it
 */
export function readFunctionAnswer(status, body) {
  if (status > 0 && status < 500) return 'ready'
  if (body.includes('BOOT_ERROR')) return 'broken'
  return 'waiting'
}

export async function askFunction(url, timeoutMs = 20_000) {
  try {
    const res = await fetch(url, {
      method: 'OPTIONS',
      signal: AbortSignal.timeout(timeoutMs),
    })
    return readFunctionAnswer(res.status, await res.text())
  } catch {
    return 'waiting'
  }
}

async function runAttempt(options) {
  const { spawnServe, ask, sleep, now, onWaiting, attemptMs, brokenMs } =
    options
  const proc = spawnServe()
  let logs = ''
  let ended = false
  proc.stdout?.on('data', (chunk) => (logs += chunk.toString()))
  proc.stderr?.on('data', (chunk) => (logs += chunk.toString()))
  proc.on('error', (err) => {
    logs += `\n${err.message}`
    ended = true
  })
  proc.on('exit', () => (ended = true))

  const startedAt = now()
  let nextNote = startedAt + 15_000
  let brokenSince = null
  let failure = 'slow'
  while (now() - startedAt < attemptMs) {
    if (ended) {
      failure = 'ended'
      break
    }
    const answer = await ask()
    // A process that ended while its last answer was on the way is not ready.
    if (answer === 'ready' && !ended) return { proc, failure: null, logs }
    if (answer === 'broken') {
      brokenSince ??= now()
      if (now() - brokenSince >= brokenMs) {
        failure = 'broken'
        break
      }
    } else {
      brokenSince = null
    }
    if (now() >= nextNote) {
      onWaiting(Math.round((now() - startedAt) / 1000))
      nextNote += 15_000
    }
    await sleep(400)
  }
  return { proc, failure, logs }
}

/**
 * Tries up to `attempts` times. An older run that was ended with Ctrl + C can
 * still be closing and take the new container away with it, and a busy
 * computer can need more than a minute, so one failed attempt says little.
 */
export async function startEdgeFunctions({
  spawnServe,
  ask,
  stop,
  removeContainer,
  onWaiting = () => {},
  onRetry = () => {},
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
  attempts = 3,
  attemptMs = 90_000,
  brokenMs = 20_000,
}) {
  let last = null
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (removeContainer()) await sleep(2_000)
    last = await runAttempt({
      spawnServe,
      ask,
      sleep,
      now,
      onWaiting,
      attemptMs,
      brokenMs,
    })
    if (!last.failure) return { ok: true, proc: last.proc }
    stop(last.proc)
    if (attempt < attempts) {
      onRetry(last.failure)
      await sleep(3_000)
    }
  }
  removeContainer()
  return {
    ok: false,
    failure: last.failure,
    logLines: lastLogLines(last.logs),
  }
}
