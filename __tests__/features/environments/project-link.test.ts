import { beforeEach, describe, expect, it, vi } from 'vitest'

/** OPE-264: repositório do cliente no ambiente adotado e de compose gerenciado (gravação, auditoria e tempo real). */

const mocks = vi.hoisted(() => ({ publish: vi.fn(async () => {}), audit: vi.fn(async () => undefined) }))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', CRIAR: 'CRIAR' } }))
vi.mock('@/lib/crypto/secretBox', () => ({ encryptSecret: (plain: string) => ({ v: 1, c: plain }), decryptSecret: (box: { c: string }) => box.c }))
vi.mock('@/features/environments/server/models', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { Environment: memoryModel(), EnvironmentDeploy: memoryModel(), EnvironmentComposeVersion: memoryModel(), EnvironmentsState: memoryModel(), environmentsDb: async () => {} }
})
vi.mock('@/lib/db/models/Project', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { Project: memoryModel() }
})
vi.mock('@/features/environments/server/settings', () => ({ envLog: { info: vi.fn(), warn: vi.fn() }, runEnvHost: vi.fn(), publishEnvironment: mocks.publish }))
vi.mock('@/lib/db/models/Agentic', () => ({ AgenticWorkbench: {} }))
vi.mock('@/features/local-docker/server/models', () => ({ LocalDockerPreview: {} }))

import { Environment } from '@/features/environments/server/models'
import { Project } from '@/lib/db/models/Project'
import { createEnvironment, updateEnvironment } from '@/features/environments/server/service'
import { projectsByRepo, storedProjectOf } from '@/features/environments/server/project-link'
import { formValuesOf } from '@/features/environments/view'
import type { EnvironmentInput } from '@/features/environments/schemas'
import type { EnvironmentDto } from '@/features/environments/types'

type Store = { docs: Record<string, unknown>[]; create: (doc: Record<string, unknown>) => Promise<{ _id: string }> }
const envs = Environment as unknown as Store
const projects = Project as unknown as Store

const adopted = { kind: 'adopted' as const, machine: 'server' as const, workingDir: '/home/casaludica/casaludica.mkt', configFiles: ['/home/casaludica/casaludica.mkt/docker-compose.yml'], projectName: 'casaludicamkt', git: true, pullOnRedeploy: false }
const central = { kind: 'central' as const, centralId: 'c1', ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'loja' }

const input = (overrides: Partial<EnvironmentInput> = {}): EnvironmentInput => ({
  name: 'Marketplace Casa Lúdica',
  slug: 'casaludica-mkt',
  source: adopted,
  env: [],
  ports: [],
  healthUrl: '',
  buildOn: 'server',
  runOn: 'server',
  limits: null,
  composeOverrides: null,
  ...overrides,
})

let mkt: string
let api: string

beforeEach(async () => {
  vi.clearAllMocks()
  envs.docs.length = 0
  projects.docs.length = 0
  mkt = String((await projects.create({ repo: 'nandobfer/casaludica.mkt', name: 'casaludica.mkt' }))._id)
  api = String((await projects.create({ repo: 'nandobfer/casaludica.mkt.api', name: 'casaludica.mkt.api' }))._id)
})

describe('vínculo do ambiente com o repositório', () => {
  it('adotado grava o repositório escolhido e audita só o owner/repo', async () => {
    const env = await createEnvironment(input({ projectId: mkt }), 'local')
    expect(env.projectId).toBe(mkt)
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ acao: 'CRIAR', depois: expect.objectContaining({ repositorio: 'nandobfer/casaludica.mkt' }) }))
  })

  it('central ignora o projectId (o vínculo vem da central)', async () => {
    const env = await createEnvironment(input({ slug: 'loja', source: central, projectId: mkt }), 'local')
    expect(env.projectId).toBeNull()
    expect(storedProjectOf({ source: central, projectId: mkt })).toBeNull()
  })

  it('repositório inexistente responde 422', async () => {
    await expect(createEnvironment(input({ projectId: 'f'.repeat(24) }), 'local')).rejects.toMatchObject({ status: 422, code: 'ENVIRONMENT_PROJECT_INVALID' })
    await expect(createEnvironment(input({ projectId: 'nao-e-id' }), 'local')).rejects.toMatchObject({ status: 422 })
    expect(envs.docs).toHaveLength(0)
  })

  it('editar sem o campo mantém o vínculo; null tira', async () => {
    const id = String((await createEnvironment(input({ projectId: mkt }), 'local'))._id)
    await updateEnvironment(id, input({ name: 'Outro nome' }), 'local')
    expect(envs.docs[0]!.projectId).toBe(mkt)
    await updateEnvironment(id, input({ projectId: null }), 'local')
    expect(envs.docs[0]!.projectId).toBeNull()
  })

  it('edição sem o campo não regrava o vínculo: uma remoção concorrente (depois da leitura) não é desfeita', async () => {
    const id = String((await createEnvironment(input({ projectId: mkt }), 'local'))._id)
    const model = Environment as unknown as { updateOne: (filter: unknown, update: { $set: Record<string, unknown> }) => Promise<unknown> }
    const original = model.updateOne
    // O dono tira o vínculo entre a leitura da edição atrasada e a gravação dela.
    model.updateOne = async (filter, update) => {
      envs.docs[0]!.projectId = null
      return original(filter, update)
    }
    try {
      await updateEnvironment(id, input({ name: 'Edição atrasada' }), 'local')
    } finally {
      model.updateOne = original
    }
    expect(envs.docs[0]!.name).toBe('Edição atrasada')
    expect(envs.docs[0]!.projectId).toBeNull()
  })

  it('repositório removido do Opex não trava a edição do resto (omitido ou o mesmo id); trocar por outro inexistente, sim', async () => {
    const id = String((await createEnvironment(input({ projectId: mkt }), 'local'))._id)
    projects.docs.splice(projects.docs.findIndex((item) => String(item._id) === mkt), 1)
    await updateEnvironment(id, input({ name: 'Sem o campo' }), 'local')
    await updateEnvironment(id, input({ name: 'Mesmo id', projectId: mkt }), 'local')
    expect(envs.docs[0]).toMatchObject({ name: 'Mesmo id', projectId: mkt })
    await expect(updateEnvironment(id, input({ projectId: 'e'.repeat(24) }), 'local')).rejects.toMatchObject({ status: 422, code: 'ENVIRONMENT_PROJECT_INVALID' })
  })

  it('trocar o repositório avisa também o de antes (o cliente antigo relê a lista)', async () => {
    const id = String((await createEnvironment(input({ projectId: mkt }), 'local'))._id)
    mocks.publish.mockClear()
    await updateEnvironment(id, input({ projectId: api }), 'local')
    expect(envs.docs[0]!.projectId).toBe(api)
    expect(mocks.publish).toHaveBeenCalledWith(id, 'updated', { projectIds: [mkt] })
    expect(mocks.audit).toHaveBeenLastCalledWith(expect.objectContaining({ antes: expect.objectContaining({ repositorio: 'nandobfer/casaludica.mkt' }), depois: expect.objectContaining({ repositorio: 'nandobfer/casaludica.mkt.api' }) }))
  })

  it('o formulário do Editar começa com o repositório salvo', () => {
    const dto = { name: 'X', slug: 'x', source: adopted, projectId: mkt, envKeys: [], ports: [], healthUrl: null, buildOn: 'server', runOn: 'server', limits: {}, composeOverrides: null, serverId: null, services: [] } as unknown as EnvironmentDto
    expect(formValuesOf(dto, { centralId: '', projectName: '' }).projectId).toBe(mkt)
    expect(formValuesOf(null, { centralId: '', projectName: '' }).projectId).toBeNull()
  })
})

describe('sugestão do Adotar', () => {
  it('casa o owner/repo do origin com o repositório do Opex sem diferenciar maiúsculas', async () => {
    projects.docs[0]!.repo = 'NandoBfer/CasaLudica.mkt'
    const map = await projectsByRepo(['nandobfer/casaludica.mkt', 'nandobfer/desconhecido'])
    expect(map.get('nandobfer/casaludica.mkt')).toBe(mkt)
    expect(map.has('nandobfer/desconhecido')).toBe(false)
    expect((await projectsByRepo([])).size).toBe(0)
  })
})
