import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  startBuildTurn: vi.fn(),
  isActive: vi.fn(),
  pendingBuilder: vi.fn(async () => false),
  /** Reservas no "banco" (OPE-242, F8): compartilhadas entre os processos simulados. */
  leases: new Map<string, { owner: string; expiresAt: number; jobId?: string | null }>(),
  models: {} as Record<string, { docs: unknown[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }>,
}))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn() }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  mocks.models.workbench = memoryModel()
  return { AgenticWorkbench: mocks.models.workbench, AgenticCentral: memoryModel(), AgenticEvent: memoryModel() }
})
vi.mock('@/features/agentic/server/hub', () => ({ isWorkbenchActive: mocks.isActive }))
vi.mock('@/features/agentic/server/workflow', () => ({ startBuildTurn: mocks.startBuildTurn }))
vi.mock('@/features/environments/server/builder', () => ({ runPendingBuilderRecreate: mocks.pendingBuilder }))
vi.mock('@/features/agentic/server/build-lease', () => {
  let seq = 0
  return {
    BUILD_LEASE_TTL_MS: 60_000,
    newLeaseOwner: () => `p-${++seq}`,
    acquireBuildLease: async (key: string, owner: string, job: { jobId?: string | null; isJobAlive?: (id: string) => Promise<boolean> } = {}) => {
      const held = mocks.leases.get(key)
      if (held && held.owner !== owner && held.expiresAt > Date.now()) return false
      if (held && held.owner !== owner && held.jobId && held.jobId !== job.jobId && job.isJobAlive && (await job.isJobAlive(held.jobId))) return false
      mocks.leases.set(key, { owner, expiresAt: Date.now() + 60_000, jobId: job.jobId ?? null })
      return true
    },
    renewBuildLease: async () => true,
    releaseBuildLease: async (key: string, owner: string) => {
      if (mocks.leases.get(key)?.owner === owner) mocks.leases.delete(key)
    },
    isBuildLeased: async (key: string) => (mocks.leases.get(key)?.expiresAt ?? 0) > Date.now(),
  }
})

import { restartStore } from '@/features/agentic/server/restart-state'
import { buildQueuePosition, buildQueuePositions, pumpBuildQueue, runExclusiveBuild, waitingBuilds } from '@/features/agentic/server/build-queue'

/** Mesa na fila global do build, com a hora de chegada (define a ordem FIFO). */
const queued = async (at: Date, overrides: Record<string, unknown> = {}) =>
  (await mocks.models.workbench.create({ centralId: 'c1', taskId: `t-${at.getTime()}`, stage: 'build_queued', runState: 'idle', buildQueuedAt: at, ...overrides }))._id as string

beforeEach(() => {
  vi.clearAllMocks()
  for (const model of Object.values(mocks.models)) model.docs.length = 0
  mocks.leases.clear()
})

describe('fila do build — posições', () => {
  it('posição 1-based pela ordem de chegada; null fora da fila', async () => {
    const first = await queued(new Date('2026-01-01T10:00:00Z'))
    const second = await queued(new Date('2026-01-01T10:01:00Z'))
    const other = await queued(new Date('2026-01-01T09:00:00Z'), { stage: 'preview' })

    expect((await waitingBuilds()).map((item) => String(item._id))).toEqual([first, second])
    expect(await buildQueuePositions()).toEqual(new Map([[first, 1], [second, 2]]))
    expect(await buildQueuePosition(first)).toBe(1)
    expect(await buildQueuePosition(second)).toBe(2)
    expect(await buildQueuePosition(other)).toBeNull()
  })
})

describe('pumpBuildQueue — um build por vez', () => {
  it('build remoto vivo não ocupa a fila local', async () => {
    await mocks.models.workbench.create({ stage: 'building', runState: 'running', previewBuild: { method: 'github' } })
    const next = await queued(new Date('2026-01-01T10:00:00Z'))
    mocks.isActive.mockReturnValue(true)
    mocks.startBuildTurn.mockResolvedValue(true)
    await pumpBuildQueue()
    expect(mocks.startBuildTurn).toHaveBeenCalledWith(next)
  })
  it('inicia só o mais antigo da fila (FIFO) e não dispara os demais', async () => {
    const first = await queued(new Date('2026-01-01T10:00:00Z'))
    await queued(new Date('2026-01-01T10:01:00Z'))
    mocks.startBuildTurn.mockResolvedValue(true)

    await pumpBuildQueue()
    expect(mocks.startBuildTurn.mock.calls.map((call) => call[0])).toEqual([first])
  })

  it('recriação pendente do builder do servidor roda antes da próxima mesa (e nunca com um build vivo)', async () => {
    const order: string[] = []
    mocks.pendingBuilder.mockImplementation(async () => {
      order.push('builder')
      return true
    })
    mocks.startBuildTurn.mockImplementation(async () => {
      order.push('mesa')
      return true
    })
    await queued(new Date('2026-01-01T10:00:00Z'))
    await pumpBuildQueue()
    expect(order).toEqual(['builder', 'mesa'])

    vi.clearAllMocks()
    await mocks.models.workbench.create({ centralId: 'c1', taskId: 'w-live', stage: 'building', runState: 'running' })
    mocks.isActive.mockReturnValue(true)
    await pumpBuildQueue()
    expect(mocks.pendingBuilder).not.toHaveBeenCalled()
  })

  it('não inicia nada quando já há um build vivo neste processo', async () => {
    await mocks.models.workbench.create({ centralId: 'c1', taskId: 'w-building', stage: 'building', runState: 'running' })
    await queued(new Date('2026-01-01T10:00:00Z'))
    mocks.isActive.mockReturnValue(true)
    mocks.startBuildTurn.mockResolvedValue(true)

    await pumpBuildQueue()
    expect(mocks.startBuildTurn).not.toHaveBeenCalled()
  })

  it('build órfão (não vivo no processo) não bloqueia a fila', async () => {
    await mocks.models.workbench.create({ centralId: 'c1', taskId: 'w-stale', stage: 'building', runState: 'running' })
    const next = await queued(new Date('2026-01-01T10:00:00Z'))
    mocks.isActive.mockReturnValue(false)
    mocks.startBuildTurn.mockResolvedValue(true)

    await pumpBuildQueue()
    expect(mocks.startBuildTurn).toHaveBeenCalledTimes(1)
    expect(mocks.startBuildTurn).toHaveBeenCalledWith(next)
  })

  it('mesa que saiu da fila (false) cede a vez para a próxima', async () => {
    const first = await queued(new Date('2026-01-01T10:00:00Z'))
    const second = await queued(new Date('2026-01-01T10:01:00Z'))
    mocks.startBuildTurn.mockResolvedValueOnce(false).mockResolvedValueOnce(true)

    await pumpBuildQueue()
    expect(mocks.startBuildTurn.mock.calls.map((call) => call[0])).toEqual([first, second])
  })

  it('nada na fila não inicia build', async () => {
    mocks.startBuildTurn.mockResolvedValue(true)
    await pumpBuildQueue()
    expect(mocks.startBuildTurn).not.toHaveBeenCalled()
  })
})

describe('runExclusiveBuild — build de fora das mesas (Ambientes) na vez da fila global', () => {
  it('espera o build vivo da mesa terminar, ocupa a vez (a fila das mesas não inicia) e aciona a fila no fim', async () => {
    const building = (await mocks.models.workbench.create({ stage: 'building', runState: 'running' }))._id as string
    const next = await queued(new Date('2026-01-01T10:00:00Z'))
    mocks.isActive.mockImplementation((id: string) => id === building)
    mocks.startBuildTurn.mockResolvedValue(true)
    const order: string[] = []
    let release!: () => void
    const job = runExclusiveBuild(
      async () => {
        order.push('externo')
        await pumpBuildQueue()
        expect(mocks.startBuildTurn).not.toHaveBeenCalled()
        await new Promise<void>((resolve) => (release = resolve))
        return 'ok'
      },
      { pollMs: 5 },
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(order).toEqual([])
    mocks.isActive.mockReturnValue(false)
    await vi.waitFor(() => expect(order).toEqual(['externo']))
    release()
    expect(await job).toBe('ok')
    await vi.waitFor(() => expect(mocks.startBuildTurn).toHaveBeenCalledWith(next))
  })

  it('dois builds externos rodam um de cada vez', async () => {
    const order: string[] = []
    const slow = (name: string) => async () => {
      order.push(`${name}:início`)
      await new Promise((resolve) => setTimeout(resolve, 10))
      order.push(`${name}:fim`)
    }
    await Promise.all([runExclusiveBuild(slow('a'), { pollMs: 5 }), runExclusiveBuild(slow('b'), { pollMs: 5 })])
    expect(order).toEqual(['a:início', 'a:fim', 'b:início', 'b:fim'])
  })
})

describe('OPE-242: fila por servidor dos Ambientes', () => {
  const deferred = () => {
    let resolve!: () => void
    const promise = new Promise<void>((done) => (resolve = done))
    return { promise, resolve }
  }

  it('servidores diferentes buildam em paralelo; no mesmo servidor, um por vez (FIFO); as mesas não seguram', async () => {
    // Uma mesa buildando na fila global não segura os servidores remotos.
    await mocks.models.workbench.create({ stage: 'building', runState: 'running' })
    mocks.isActive.mockReturnValue(true)
    const order: string[] = []
    const a1 = deferred()
    const first = runExclusiveBuild(async () => {
      order.push('a1:start')
      await a1.promise
      order.push('a1:end')
    }, { queue: 'server:a' })
    const second = runExclusiveBuild(async () => order.push('a2'), { queue: 'server:a' })
    const other = runExclusiveBuild(async () => order.push('b1'), { queue: 'server:b' })
    await other
    expect(order).toEqual(['a1:start', 'b1'])
    a1.resolve()
    await Promise.all([first, second])
    expect(order).toEqual(['a1:start', 'b1', 'a1:end', 'a2'])
  })

  it('isBuildActive por fila: o build de um servidor não conta como o da fila global', async () => {
    const { isBuildActive } = await import('@/features/agentic/server/build-queue')
    const gate = deferred()
    const job = runExclusiveBuild(() => gate.promise, { queue: 'server:c' })
    await new Promise((resolve) => setImmediate(resolve))
    expect(await isBuildActive('server:c')).toBe(true)
    expect(await isBuildActive('server:d')).toBe(false)
    expect(await isBuildActive()).toBe(false)
    gate.resolve()
    await job
    expect(await isBuildActive('server:c')).toBe(false)
  })
})

describe('OPE-242 (F8): reserva da fila de um servidor entre processos', () => {
  it('outro processo (pr\u00e9via no mesmo banco) segurando a fila: este espera; ao liberar, builda; servidores diferentes seguem em paralelo', async () => {
    // A reserva de outro processo no servidor A (a fila em mem\u00f3ria deste processo est\u00e1 livre).
    mocks.leases.set('server:a', { owner: 'outro-processo', expiresAt: Date.now() + 60_000 })
    const { isBuildActive } = await import('@/features/agentic/server/build-queue')
    expect(await isBuildActive('server:a')).toBe(true)
    const order: string[] = []
    const waiting = runExclusiveBuild(async () => order.push('a'), { queue: 'server:a', pollMs: 5 })
    await runExclusiveBuild(async () => order.push('b'), { queue: 'server:b', pollMs: 5 })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(order).toEqual(['b'])
    mocks.leases.delete('server:a')
    await waiting
    expect(order).toEqual(['b', 'a'])
    // Terminado, a reserva sai.
    expect(mocks.leases.has('server:a')).toBe(false)
  })
})

describe('OPE-242 (F8): reserva vencida presa ao job remoto', () => {
  it('a produção reiniciou com o build ainda rodando: a reserva venceu, mas outro processo espera o job terminar', async () => {
    mocks.leases.set('server:a', { owner: 'producao', expiresAt: Date.now() - 1_000, jobId: 'envdeploy-d1-3' })
    let alive = true
    const isJobAlive = vi.fn(async () => alive)
    const order: string[] = []
    const waiting = runExclusiveBuild(async () => order.push('previa'), { queue: 'server:a', pollMs: 5, jobId: 'envdeploy-d2-3', isJobAlive })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(order).toEqual([])
    expect(isJobAlive).toHaveBeenCalledWith('envdeploy-d1-3')
    alive = false
    await waiting
    expect(order).toEqual(['previa'])
  })
})

describe('OPE-281: build que caiu com o reinício do Opex', () => {
  const lostBuild = async (previewBuild: Record<string, unknown> = { method: 'local', job: 'build-1' }) => {
    const { _id } = await mocks.models.workbench.create({ stage: 'building', runState: 'interrupted', restart: { status: 'pending', stage: 'building', at: new Date() }, previewBuild })
    return String(_id)
  }

  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('OPEX_PREVIEW', '')
    mocks.isActive.mockReturnValue(false)
    mocks.startBuildTurn.mockResolvedValue(true)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    Object.assign(restartStore(), { sweep: null, sweepStartedAt: 0 })
    restartStore().targets.clear()
  })

  it('à espera da retomada, segura a fila: não começa um segundo build', async () => {
    const id = await lostBuild()
    await queued(new Date('2026-01-01T10:00:00Z'))
    restartStore().targets.add(`workbench:${id}`)
    await pumpBuildQueue()
    expect(mocks.startBuildTurn).not.toHaveBeenCalled()
    // A retomada desistiu dele: a fila anda.
    restartStore().targets.clear()
    await pumpBuildQueue()
    expect(mocks.startBuildTurn).toHaveBeenCalledTimes(1)
  })

  it('build remoto à espera da retomada não segura a fila local', async () => {
    const id = await lostBuild({ method: 'github' })
    await queued(new Date('2026-01-01T10:00:00Z'))
    restartStore().targets.add(`workbench:${id}`)
    await pumpBuildQueue()
    expect(mocks.startBuildTurn).toHaveBeenCalledTimes(1)
  })

  it('espera a varredura do início antes de decidir', async () => {
    let done: () => void = () => undefined
    Object.assign(restartStore(), { sweep: new Promise<void>((resolve) => (done = resolve)), sweepStartedAt: Date.now() })
    await queued(new Date('2026-01-01T10:00:00Z'))
    const pumping = pumpBuildQueue()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.startBuildTurn).not.toHaveBeenCalled()
    done()
    await pumping
    expect(mocks.startBuildTurn).toHaveBeenCalledTimes(1)
  })

  it('varredura presa: a fila deixa de esperar depois de 30 s do início dela', async () => {
    Object.assign(restartStore(), { sweep: new Promise<void>(() => undefined), sweepStartedAt: Date.now() - 30_000 })
    await queued(new Date('2026-01-01T10:00:00Z'))
    await pumpBuildQueue()
    expect(mocks.startBuildTurn).toHaveBeenCalledTimes(1)
  })
})
