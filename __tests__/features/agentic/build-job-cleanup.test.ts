import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ release: vi.fn<(jobId: string) => Promise<boolean>>(async () => true) }))

vi.unmock('@/features/agentic/server/build-job-cleanup')
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn() }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/agentic/server/preview-build', () => ({ releasePreviewBuild: mocks.release }))
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { AgenticWorkbench: memoryModel(), AgenticBuildJob: memoryModel() }
})

import { AgenticBuildJob, AgenticWorkbench } from '@/lib/db/models/Agentic'
import { BUILD_JOB_GRACE_MS, BUILD_JOB_RETRY_MS, holdBuildJob, processPendingBuildJobs, releaseBuildJob } from '@/features/agentic/server/build-job-cleanup'

type Docs = { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<unknown> }
const jobs = AgenticBuildJob as unknown as Docs
const benches = AgenticWorkbench as unknown as Docs
const pending = () => jobs.docs.map((job) => job._id)
const pass = (ms: number) => void vi.setSystemTime(Date.now() + ms)
const MINUTE = 60_000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.clearAllMocks()
  mocks.release.mockImplementation(async () => true)
  jobs.docs.length = 0
  benches.docs.length = 0
})
afterEach(() => void vi.useRealTimers())

describe('limpeza pendente dos jobs de build', () => {
  it('espera a folga (a leitura da versão ainda pode usar o job) e então limpa; registrar de novo renova a folga', async () => {
    await holdBuildJob('mesa-1', 'build-1')
    await holdBuildJob('mesa-1', 'build-2')
    pass(BUILD_JOB_GRACE_MS - 1_000)
    expect(await processPendingBuildJobs()).toBe(0)
    await holdBuildJob('mesa-1', 'build-2')
    pass(2_000)
    expect(await processPendingBuildJobs()).toBe(1)
    expect(mocks.release.mock.calls).toEqual([['build-1']])
    expect(pending()).toEqual(['build-2'])
  })

  it('host fora do ar ou erro: a pendência fica, sem lançar, e sai quando o host volta', async () => {
    await holdBuildJob('mesa-1', 'build-1')
    await holdBuildJob('mesa-2', 'build-2')
    mocks.release.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('fora'))
    pass(BUILD_JOB_GRACE_MS)
    expect(await processPendingBuildJobs()).toBe(0)
    expect(pending()).toEqual(['build-1', 'build-2'])
    pass(BUILD_JOB_RETRY_MS)
    expect(await processPendingBuildJobs()).toBe(2)
    expect(pending()).toEqual([])
  })

  it('cinco jobs que sempre falham não seguram o sexto', async () => {
    for (let i = 1; i <= 6; i++) await holdBuildJob('mesa-1', `build-${i}`)
    mocks.release.mockImplementation(async (jobId) => jobId === 'build-6')
    pass(BUILD_JOB_GRACE_MS)
    expect(await processPendingBuildJobs()).toBe(0)
    expect(mocks.release).toHaveBeenCalledTimes(5)
    pass(MINUTE)
    expect(await processPendingBuildJobs()).toBe(1)
    expect(pending()).toEqual(['build-1', 'build-2', 'build-3', 'build-4', 'build-5'])
  })

  it('mesmo com todos vencidos de novo, quem falhou vai para o fim da fila', async () => {
    for (let i = 1; i <= 6; i++) await holdBuildJob('mesa-1', `build-${i}`)
    mocks.release.mockImplementation(async (jobId) => jobId === 'build-6')
    pass(BUILD_JOB_GRACE_MS)
    await processPendingBuildJobs()
    // A rotina ficou parada além da espera: os seis estão vencidos.
    pass(BUILD_JOB_RETRY_MS + MINUTE)
    expect(await processPendingBuildJobs()).toBe(1)
    expect(pending()).not.toContain('build-6')
  })

  it('app que cai no meio da tentativa: a próxima espera já está gravada', async () => {
    await holdBuildJob('mesa-1', 'build-1')
    mocks.release.mockReturnValueOnce(new Promise(() => undefined))
    pass(BUILD_JOB_GRACE_MS)
    void processPendingBuildJobs()
    await vi.waitFor(() => expect(mocks.release).toHaveBeenCalledTimes(1))
    expect((jobs.docs[0]!.nextAttemptAt as Date).getTime()).toBeGreaterThan(Date.now() + BUILD_JOB_RETRY_MS - 5_000)
  })

  it('a mesa é conferida pelo id, no fluxo imediato e na rotina: não percorre a coleção', async () => {
    const exists = vi.spyOn(AgenticWorkbench, 'exists')
    await holdBuildJob('mesa-1', 'build-1')
    await releaseBuildJob('mesa-1', 'build-1')
    await holdBuildJob('mesa-2', 'build-2')
    pass(BUILD_JOB_GRACE_MS)
    await processPendingBuildJobs()
    expect(exists.mock.calls).toEqual([[{ _id: 'mesa-1', 'previewBuild.job': 'build-1' }], [{ _id: 'mesa-2', 'previewBuild.job': 'build-2' }]])
    exists.mockRestore()
  })

  it('app que caiu antes de a mesa gravar o fim do build: o resultado fica no host até a mesa soltá-lo', async () => {
    await benches.create({ _id: 'mesa-1', previewBuild: { method: 'local', job: 'build-1' } })
    await holdBuildJob('mesa-1', 'build-1')
    expect(await releaseBuildJob('mesa-1', 'build-1')).toBe(false)
    expect(mocks.release).not.toHaveBeenCalled()
    expect(pending()).toEqual(['build-1'])
    // Pela rotina também: ela usa a mesa gravada no registro.
    pass(BUILD_JOB_RETRY_MS)
    expect(await processPendingBuildJobs()).toBe(0)
    expect(mocks.release).not.toHaveBeenCalled()
    benches.docs[0]!.previewBuild = { method: 'local', passed: true }
    pass(BUILD_JOB_RETRY_MS)
    expect(await processPendingBuildJobs()).toBe(1)
  })
})
