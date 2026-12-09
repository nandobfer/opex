import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EnvironmentDeploySummaryDto, EnvironmentDto } from '@/features/environments/types'

/** Barra "Implantando" do card (OPE-247): a lista leva o início e a mesma estimativa do `meta` do stream. */

const mocks = vi.hoisted(() => ({ estimate: vi.fn(), progress: vi.fn(), action: vi.fn() }))
vi.mock('@/features/environments/server/estimate', () => ({ loadDeployEstimate: mocks.estimate }))
vi.mock('@/features/environments/server/deploy-page', () => ({ loadStartedDeploy: mocks.progress }))
vi.mock('@/features/environments/server/deploy', () => ({ runEnvironmentAction: mocks.action }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'owner' }) }))

import { withDeployProgress } from '@/features/environments/server/service'
import { toPortalEnvironment } from '@/features/environments/server/portal'
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/environments/[id]/actions/route'

const DEPLOY_ID = '6aff3402386f0b26bb31047b'

const deploy = (overrides: Partial<EnvironmentDeploySummaryDto> = {}): EnvironmentDeploySummaryDto => ({
  id: DEPLOY_ID,
  kind: 'deploy',
  status: 'running',
  ref: 'main',
  commit: null,
  buildOn: 'server',
  runOn: 'server',
  error: null,
  startedAt: '2026-12-03T10:00:00.000Z',
  finishedAt: null,
  durationMs: null,
  version: null,
  skipBuild: false,
  resumed: false,
  composeVersion: null,
  ...overrides,
})

const env = (overrides: Partial<EnvironmentDto> = {}): EnvironmentDto => ({
  id: 'e1',
  name: 'Loja',
  slug: 'loja',
  source: { kind: 'central', centralId: 'c1', ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'loja' },
  envKeys: [],
  ports: [],
  healthUrl: null,
  buildOn: 'server',
  runOn: 'server',
  limits: { mode: 'shared', memoryGb: null, cpus: null, swapGb: null },
  limitsConfigured: false,
  deployedLimits: null,
  composeOverrides: null,
  deployedComposeOverrides: null,
  deployedOn: { buildOn: 'server', runOn: 'server' },
  deployedVersion: null,
  deployedComposeVersion: null,
  lastDeploy: deploy(),
  services: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
})

beforeEach(() => vi.clearAllMocks())

describe('POST /api/environments/[id]/actions (F5)', () => {
  const post = (body: unknown) => POST(new NextRequest('http://localhost/api/environments/e1/actions', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: 'e1' }) })

  it('deploy iniciado devolve o progresso do servidor (o mesmo do meta do modal) e o serverNow', async () => {
    const progress = { deployId: DEPLOY_ID, startedAt: '2026-12-03T10:00:00.000Z', estimateMs: 240_000, sampleSize: 5, initial: false }
    mocks.action.mockResolvedValue({ deployId: DEPLOY_ID, output: null })
    mocks.progress.mockResolvedValue({ progress, finished: null })
    const res = await post({ action: 'deploy', ref: '' })
    const json = await res.json()
    expect(json.data).toMatchObject({ deployId: DEPLOY_ID, output: null, progress, finished: null })
    expect(typeof json.data.serverNow).toBe('string')
    expect(mocks.progress).toHaveBeenCalledWith(DEPLOY_ID)
  })

  it('regressão F8: deploy que já encerrou volta como `finished` (o resumo final), sem progresso', async () => {
    const finished = { id: DEPLOY_ID, status: 'failed', error: 'build falhou' }
    mocks.action.mockResolvedValue({ deployId: DEPLOY_ID, output: null })
    mocks.progress.mockResolvedValue({ progress: null, finished })
    const json = await (await post({ action: 'deploy', ref: '' })).json()
    expect(json.data).toMatchObject({ progress: null, finished })
  })

  it('ação sem deploy (logs): sem progresso', async () => {
    mocks.action.mockResolvedValue({ deployId: null, output: 'linhas' })
    const json = await (await post({ action: 'logs' })).json()
    expect(json.data).toMatchObject({ deployId: null, output: 'linhas', progress: null, finished: null })
    expect(mocks.progress).not.toHaveBeenCalled()
  })
})

describe('withDeployProgress', () => {
  it('deploy em andamento: início e a estimativa do próprio ambiente', async () => {
    mocks.estimate.mockResolvedValue({ estimateMs: 240_000, sampleSize: 5, initial: false })
    const [item] = await withDeployProgress([env()])
    expect(item!.deployProgress).toEqual({ deployId: DEPLOY_ID, startedAt: '2026-12-03T10:00:00.000Z', estimateMs: 240_000, sampleSize: 5, initial: false })
    const arg = mocks.estimate.mock.calls[0]![0] as { _id: unknown; environmentId: string; kind: string }
    expect(String(arg._id)).toBe(DEPLOY_ID)
    expect(arg).toMatchObject({ environmentId: 'e1', kind: 'deploy' })
  })

  it('sem deploy em andamento: null, sem consultar a estimativa', async () => {
    const items = await withDeployProgress([env({ lastDeploy: deploy({ status: 'success' }) }), env({ id: 'e2', lastDeploy: null })])
    expect(items.map((item) => item.deployProgress)).toEqual([null, null])
    expect(mocks.estimate).not.toHaveBeenCalled()
  })

  it('falha na estimativa (sem histórico legível): barra indeterminada', async () => {
    mocks.estimate.mockResolvedValue({ estimateMs: null, sampleSize: 0, initial: false })
    const [item] = await withDeployProgress([env()])
    expect(item!.deployProgress!.estimateMs).toBeNull()
  })

  it('OPE-265: o portal do cliente recebe o mesmo progresso (barra "Implantando"); sem deploy em andamento, null', async () => {
    mocks.estimate.mockResolvedValue({ estimateMs: 240_000, sampleSize: 5, initial: false })
    const [item] = await withDeployProgress([env()])
    expect(toPortalEnvironment(item!).deployProgress).toEqual(item!.deployProgress)
    expect(toPortalEnvironment(item!).deployProgress!.estimateMs).toBe(240_000)
    const [idle] = await withDeployProgress([env({ lastDeploy: deploy({ status: 'success' }) })])
    expect(toPortalEnvironment(idle!).deployProgress).toBeNull()
  })
})
