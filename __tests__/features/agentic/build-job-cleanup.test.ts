import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ release: vi.fn<(jobId: string) => Promise<boolean>>(async () => true) }))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn() }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/agentic/server/preview-build', () => ({ releasePreviewBuild: mocks.release }))
vi.mock('@/lib/db/models/Agentic', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { AgenticWorkbench: memoryModel() }
})

import { AgenticWorkbench } from '@/lib/db/models/Agentic'
import { BUILD_JOB_GRACE_MS, processPendingBuildJobs, releaseBuildJobsOf } from '@/features/agentic/server/build-job-cleanup'

const model = AgenticWorkbench as unknown as { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }
const old = () => new Date(Date.now() - BUILD_JOB_GRACE_MS - 1_000)
const pending = (index = 0) => Object.keys(model.docs[index]!.pendingBuildJobs as object)

beforeEach(() => {
  vi.clearAllMocks()
  model.docs.length = 0
})

describe('limpeza pendente dos jobs de build', () => {
  it('job do build anterior continua pendente depois de outro build: os dois saem, em qualquer etapa da mesa', async () => {
    await model.create({ stage: 'pr_open', pendingBuildJobs: { 'build-1': old(), 'build-2': old() } })
    await model.create({ stage: 'done', pendingBuildJobs: { 'build-3': old() } })
    await model.create({ stage: 'preview' })
    await model.create({ stage: 'preview', pendingBuildJobs: {} })
    expect(await processPendingBuildJobs()).toBe(3)
    expect(mocks.release.mock.calls.flat().sort()).toEqual(['build-1', 'build-2', 'build-3'])
    expect([pending(0), pending(1)]).toEqual([[], []])
  })

  it('host fora do ar ou erro: a pendência fica, sem lançar, e a próxima passada conclui', async () => {
    await model.create({ pendingBuildJobs: { 'build-1': old(), 'build-2': old() } })
    mocks.release.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('fora'))
    expect(await processPendingBuildJobs()).toBe(0)
    expect(pending()).toEqual(['build-1', 'build-2'])
    expect(await processPendingBuildJobs()).toBe(2)
    expect(pending()).toEqual([])
  })

  it('job recente espera: a leitura da versão ainda pode usá-lo', async () => {
    await model.create({ pendingBuildJobs: { 'build-1': old(), 'build-2': new Date() } })
    expect(await processPendingBuildJobs()).toBe(1)
    expect(pending()).toEqual(['build-2'])
  })

  it('exclusão: só as mesas do filtro, sem folga', async () => {
    await model.create({ centralId: 'c1', pendingBuildJobs: { 'build-1': new Date() } })
    await model.create({ centralId: 'c2', pendingBuildJobs: { 'build-2': new Date() } })
    await releaseBuildJobsOf({ centralId: 'c1' })
    expect(mocks.release.mock.calls).toEqual([['build-1']])
    expect(pending(1)).toEqual(['build-2'])
  })
})
