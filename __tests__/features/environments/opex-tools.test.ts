import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  envs: [] as Record<string, unknown>[],
  createEnvironment: vi.fn(async (input: Record<string, unknown>) => ({ _id: 'e9', ...input })),
  updateEnvironment: vi.fn(async (id: string, input: { env: { key: string }[]; limits?: unknown }) => ({ _id: id, slug: 'loja', env: input.env, limits: input.limits })),
  runEnvironmentAction: vi.fn(async (_id: string, input: { action: string }) => ({ deployId: input.action === 'deploy' || input.action === 'move' ? 'd1' : null, output: input.action === 'logs' ? '\u001b[32mapp | ok\u001b[0m\napp | linha 2\n' : null })),
  deleteEnvironment: vi.fn(async () => undefined),
  getDeploy: vi.fn(),
  runRegistryCleanup: vi.fn(async () => '2 tag(s) apagada(s)'),
  notifyRegistry: vi.fn(async () => undefined),
  builderStatus: vi.fn(),
  saveBuilder: vi.fn(),
  builderAction: vi.fn(),
  updateServer: vi.fn(async (_id: string, input: Record<string, unknown>) => ({ ...SERVER, name: input.name, host: input.host, hostFingerprint: input.hostFingerprint, settings: input.settings })),
  runServerCommand: vi.fn(async () => ({ servidor: 'Produção', codigo: 0, duracaoMs: 5, saida: 'ok', cortada: false })),
}))

vi.mock('@/features/environments/server/settings', () => ({
  runEnvHost: 'host-runner',
  envLog: { warn: vi.fn(), info: vi.fn() },
}))
vi.mock('@/features/environments/server/servers', () => ({
  listServers: async () => [SERVER],
  getServer: async () => SERVER,
  loadOpexServerDoc: async () => ({ _id: 'srv-opex' }),
  updateServer: mocks.updateServer,
  resolveServerRef: async (ref: string) => (ref.toLowerCase() === 'opex' ? { _id: 'srv-opex', kind: 'opex', name: 'Servidor do Opex' } : { _id: 'a'.repeat(24), kind: 'custom', name: 'Produção' }),
  runServerCommand: mocks.runServerCommand,
}))
const SERVER = {
  id: 'srv-opex',
  kind: 'opex',
  isDefault: true,
  name: 'Servidor do Opex',
  host: '192.168.0.64',
  port: 22,
  username: 'burgos',
  authKind: 'key',
  hasPassword: false,
  hasPrivateKey: true,
  hasPassphrase: false,
  keyInfo: { type: 'ed25519', fingerprint: 'SHA256:+bl1FI/eZiCmpw5kfB0fdkP3nXCTaxRI8v4RGC793j8', fileName: null, encrypted: false },
  hostFingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  hostKeyMismatch: null,
  lastTest: null,
  settings: { baseDir: 'opex-envs', registryPort: 5050, keepTags: 5, portLinkHost: '' },
  readiness: 'ready',
  reason: null,
  environmentCount: 1,
  environments: [{ id: 'e1', name: 'Loja' }],
  createdAt: '',
  updatedAt: '',
}
vi.mock('@/features/environments/server/service', () => ({
  resolveEnvironmentRef: async (ref: string) => {
    const found = mocks.envs.find((env) => env._id === ref || env.slug === ref)
    if (!found) {
      const { DomainError } = await import('@/lib/api/route')
      throw new DomainError(404, `Ambiente "${ref}" não encontrado`, 'ENVIRONMENT_NOT_FOUND')
    }
    return found
  },
  createEnvironment: mocks.createEnvironment,
  updateEnvironment: mocks.updateEnvironment,
  getDeploy: mocks.getDeploy,
  getEnvironment: async () => LIST_ITEM,
  listEnvironments: async () => ({
    items: [LIST_ITEM],
    unmanaged: [{ machine: 'server', projectName: 'crm', workingDir: '/srv/crm', configFiles: ['/srv/crm/docker-compose.yml'], git: true, containers: 2, running: 2 }],
    pcAvailable: true,
    pcReason: null,
    checkedAt: '2026-10-28T12:00:00.000Z',
  }),
}))
const LIST_ITEM = {
  id: 'e1',
  name: 'Loja',
  slug: 'loja',
  source: { kind: 'central', centralId: 'c1', ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'loja' },
  envKeys: ['TOKEN'],
  ports: [8080],
  healthUrl: null,
  buildOn: 'server',
  runOn: 'pc',
  limits: { mode: 'shared', memoryGb: 8, swapGb: null, cpus: 2 },
  limitsConfigured: true,
  deployedLimits: { mode: 'shared', memoryGb: 8, swapGb: null, cpus: 2 },
  deployedOn: { buildOn: 'server', runOn: 'pc' },
  deployedVersion: '1.2.0',
  lastDeploy: null,
  services: [{ service: 'app', container: 'loja-app-1', state: 'running', status: 'Up', ports: '8080', cpu: null, memory: null, version: '1.3.0', limits: { memoryGb: 4, swapGb: null, cpus: 2 } }],
  createdAt: '',
  updatedAt: '',
}
vi.mock('@/features/environments/server/deploy', () => ({ runEnvironmentAction: mocks.runEnvironmentAction, deleteEnvironment: mocks.deleteEnvironment }))
vi.mock('@/features/environments/server/registry', () => ({ runRegistryCleanup: mocks.runRegistryCleanup, getRegistryStatus: async () => ({ running: true, port: 5050, detail: 'No ar' }) }))
vi.mock('@/features/environments/server/opex-notice', () => ({ notifyOpexRegistryCleanup: mocks.notifyRegistry }))
vi.mock('@/features/environments/server/builder', () => ({ getBuilderStatus: mocks.builderStatus, saveBuilderConfig: mocks.saveBuilder, runBuilderAction: mocks.builderAction }))

import { ED25519_PRIVATE, ED25519_PUBLIC } from '../../helpers/ssh-keys'
import { environmentTools } from '@/features/opex-agent/server/tools/environments'
import { toolErrorMessage } from '@/features/opex-agent/server/tools/define'
import { toolConfirms as needsConfirmation } from '@/features/opex-agent/tool-tree'

const context = { sessionId: 's1', actorId: 'local' }
type AnyTool = { name: string; risk: string; input: { parse: (value: unknown) => unknown }; summarize?: (input: never) => string; redact?: (input: never) => unknown; execute: (input: unknown, ctx: typeof context & Record<string, unknown>) => Promise<unknown> }
const find = (name: string) => environmentTools.find((tool) => tool.name === name) as unknown as AnyTool
const run = (name: string, input: unknown) => find(name).execute(find(name).input.parse(input), context)

const loja = { _id: 'e1', name: 'Loja', slug: 'loja', source: { kind: 'central', centralId: 'c1', ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'loja' }, env: [{ key: 'TOKEN', value: { c: 'segredo' } }], ports: [8080], healthUrl: null, buildOn: 'server', runOn: 'server', deployedOn: { buildOn: 'server', runOn: 'server' } }
const adotado = { ...loja, _id: 'e2', slug: 'crm', source: { kind: 'adopted', machine: 'server', workingDir: '/srv/crm', configFiles: ['/srv/crm/docker-compose.yml'], projectName: 'crm', git: true, pullOnRedeploy: false } }

const minio = { ...loja, _id: 'e3', slug: 'minio', name: 'MinIO', source: { kind: 'managed', projectName: 'minio', services: [], composeVersion: 2 } }

beforeEach(() => {
  mocks.envs = [loja, adotado, minio]
  vi.clearAllMocks()
})

describe('ferramentas do Agente Opex para os ambientes', () => {
  it('todas são do grupo Ambientes (só no agente do dono); as que mudam produção pedem confirmação por padrão', () => {
    for (const tool of environmentTools) expect(tool).toMatchObject({ group: 'environments' })
    for (const name of ['deploy_environment', 'move_environment', 'stop_environment', 'delete_environment']) expect(find(name).risk).toBe('destructive')
    for (const name of ['restart_environment', 'clean_environments_registry', 'update_environment', 'adopt_project', 'update_environments_settings', 'deploy_environment']) expect(needsConfirmation(find(name) as never)).toBe(true)
    for (const name of ['create_environment', 'start_environment', 'list_environments', 'get_environment_logs']) expect(needsConfirmation(find(name) as never)).toBe(false)
  })

  it('builder do servidor: leitura, configuração por patch sobre o salvo (ou o do host) e ações pelos mesmos serviços', async () => {
    const saved = { name: 'limited-builder', memoryGb: 24, cpus: 6, swapGb: 16, useAsDefault: true, allowNetworkHost: true }
    const dto = { config: null, name: 'limited-builder', managed: false, status: 'running', driver: 'docker-container', container: 'buildx_buildkit_limited-builder0', isHostDefault: true, applied: { memoryGb: 24, swapGb: 16, cpus: 6 }, limitsDiffer: false, flags: [], unknownFlags: [], usage: null, host: { cpus: 8, memoryGb: 31 }, suggested: saved, pending: null, lastAction: null, buildRunning: false, error: null, checkedAt: '' }
    mocks.builderStatus.mockResolvedValue(dto)
    mocks.saveBuilder.mockResolvedValue({ builder: dto, message: 'ok' })
    mocks.builderAction.mockResolvedValue({ builder: dto, message: 'apagado' })

    expect(await run('get_environments_builder', {})).toMatchObject({ nome: 'limited-builder', gerenciado: false, estado: 'No ar', limitesAplicados: 'RAM 24 GiB · swap +16 GiB · 6 CPUs', sugestaoParaGerenciar: saved })
    await run('configure_environments_builder', { memoryGb: 16, cpus: null })
    expect(mocks.saveBuilder).toHaveBeenCalledWith({ ...saved, memoryGb: 16, cpus: null }, 'local', 'host-runner', null)
    await run('delete_environments_builder', { force: true })
    expect(mocks.builderAction).toHaveBeenCalledWith({ action: 'delete', confirm: true, force: true }, 'local', 'host-runner', null)

    for (const name of ['stop_environments_builder', 'recreate_environments_builder', 'delete_environments_builder']) expect(find(name).risk).toBe('destructive')
    for (const name of ['configure_environments_builder', 'delete_environments_builder']) expect(needsConfirmation(find(name) as never)).toBe(true)
    expect(find('get_environments_builder').risk).toBe('read')
    for (const name of ['create_environments_builder', 'start_environments_builder']) {
      expect(find(name).risk).toBe('write')
      expect(needsConfirmation(find(name) as never)).toBe(false)
    }
    expect(find('configure_environments_builder').risk).toBe('write')
    for (const tool of environmentTools.filter((item) => item.name.endsWith('_environments_builder'))) expect(tool).toMatchObject({ group: 'environments' })
  })

  it('derrubar/apagar o builder pela ferramenta: sem force vai sem force (o serviço recusa com build em andamento)', async () => {
    const { DomainError } = await import('@/lib/api/route')
    mocks.builderAction.mockRejectedValue(new DomainError(409, 'Há um build em andamento', 'BUILDER_BUILD_RUNNING'))
    await expect(run('stop_environments_builder', {})).rejects.toMatchObject({ code: 'BUILDER_BUILD_RUNNING' })
    expect(mocks.builderAction).toHaveBeenCalledWith({ action: 'stop', confirm: false, force: false }, 'local', 'host-runner', null)
    await expect(run('delete_environments_builder', {})).rejects.toMatchObject({ code: 'BUILDER_BUILD_RUNNING' })
    expect(mocks.builderAction).toHaveBeenLastCalledWith({ action: 'delete', confirm: true, force: false }, 'local', 'host-runner', null)
  })

  it('lista agrupada por máquina com estado, versão e serviços no ar', async () => {
    const out = (await run('list_environments', {})) as { servidor: unknown[]; pc: Record<string, unknown>[]; naoGerenciados: number }
    expect(out.servidor).toHaveLength(0)
    expect(out.pc[0]).toMatchObject({ slug: 'loja', estado: 'No ar', servicosNoAr: '1/1', versao: 'v1.3.0', limites: 'RAM 4 GiB · swap padrão · 2 CPUs' })
    expect(out.naoGerenciados).toBe(1)
  })

  it('cria pela central com slug sugerido e esconde os valores das variáveis no card', async () => {
    const input = { name: 'Loja Homologação', centralId: 'c1', env: [{ key: 'TOKEN', value: 'abc123' }] }
    await run('create_environment', input)
    expect(mocks.createEnvironment).toHaveBeenCalledWith(expect.objectContaining({ slug: 'loja-homologacao', source: expect.objectContaining({ kind: 'central', ref: 'main', projectName: 'loja-homologacao' }) }), 'local')
    const tool = find('create_environment')
    expect(JSON.stringify(tool.redact!(input as never))).not.toContain('abc123')
    expect(tool.summarize!(input as never)).not.toContain('abc123')
  })

  it('edita só os campos enviados; variável sem valor mantém o salvo', async () => {
    await run('update_environment', { environment: 'loja', ref: 'release', env: [{ key: 'TOKEN' }, { key: 'NOVA', value: 'x' }] })
    expect(mocks.updateEnvironment).toHaveBeenCalledWith('e1', expect.objectContaining({ name: 'Loja', ports: [8080], source: expect.objectContaining({ ref: 'release' }), env: [{ key: 'TOKEN', value: '' }, { key: 'NOVA', value: 'x' }] }), 'local')
  })

  it('limites (OPE-193): detalhe com salvos, aplicados e divergência; criar e editar aceitam `limits` (substitui)', async () => {
    const detail = (await run('get_environment', { environment: 'loja' })) as { limites: Record<string, unknown>; servicos: Record<string, unknown>[] }
    expect(detail.limites).toMatchObject({ salvos: 'RAM 8 GiB · swap padrão · 2 CPUs', aplicados: 'RAM 4 GiB · swap padrão · 2 CPUs', diferem: true })
    expect(detail.servicos[0]).toMatchObject({ servico: 'app', limites: 'RAM 4 GiB · swap padrão · 2 CPUs' })

    const limits = { mode: 'service', services: [{ service: 'app', memoryGb: 2, swapGb: 0, cpus: 1.5 }] }
    const out = await run('update_environment', { environment: 'loja', limits })
    expect(mocks.updateEnvironment).toHaveBeenCalledWith('e1', expect.objectContaining({ limits, ports: [8080] }), 'local')
    expect(out).toMatchObject({ limites: 'app: RAM 2 GiB · sem swap · 1,5 CPUs' })
    expect(find('update_environment').summarize!({ environment: 'loja', limits } as never)).toContain('limits')
    // Sem `limits`, mantém os salvos: documento sem o campo continua "nunca configurado" (null).
    await run('update_environment', { environment: 'loja', ports: [9090] })
    expect(mocks.updateEnvironment).toHaveBeenLastCalledWith('e1', expect.objectContaining({ limits: null }), 'local')
    mocks.envs = [{ ...mocks.envs[0]!, limits: { mode: 'shared', memoryGb: 3, swapGb: null, cpus: null } }]
    await run('update_environment', { environment: 'loja', ports: [9090] })
    expect(mocks.updateEnvironment).toHaveBeenLastCalledWith('e1', expect.objectContaining({ limits: { mode: 'shared', memoryGb: 3, swapGb: null, cpus: null } }), 'local')
    // Swap sem RAM é recusado como na tela.
    expect(() => find('update_environment').input.parse({ environment: 'loja', limits: { mode: 'shared', memoryGb: null, swapGb: 1, cpus: null } })).toThrow(/Defina a RAM/)

    await run('create_environment', { name: 'Nova', centralId: 'c1', limits: { mode: 'shared', memoryGb: 1, swapGb: null, cpus: null } })
    expect(mocks.createEnvironment).toHaveBeenLastCalledWith(expect.objectContaining({ limits: { mode: 'shared', memoryGb: 1, swapGb: null, cpus: null } }), 'local')
    await run('create_environment', { name: 'Outra', centralId: 'c1' })
    expect(mocks.createEnvironment).toHaveBeenLastCalledWith(expect.objectContaining({ limits: null }), 'local')
  })

  it('serviços do compose (OPE-211): detalhe com salvos, implantados e divergência; criar e editar aceitam `composeOverrides` (substitui; ausente mantém)', async () => {
    const app = { service: 'app', image: 'nginx:1.27', command: null, entrypoint: null, environment: [{ key: 'A', value: 'texto' }], labels: null, ports: null, volumes: null, restart: null, healthcheck: null, dependsOn: null }
    const saved = { services: [app], yaml: '' }
    Object.assign(LIST_ITEM, { composeOverrides: saved, deployedComposeOverrides: null })
    try {
      const detail = (await run('get_environment', { environment: 'loja' })) as { ajustesDosServicos: Record<string, unknown> }
      expect(detail.ajustesDosServicos).toMatchObject({ salvos: 'app imagem nginx:1.27, environment (1: A)', implantados: 'sem ajustes', diferem: true, configuracao: { services: [{ ...app, environment: [{ key: 'A', value: '[valor oculto]' }] }], yaml: '' } })
      expect(JSON.stringify(detail)).not.toContain('texto')
      const list = (await run('list_environments', {})) as { pc: Record<string, unknown>[] }
      expect(list.pc[0]).toMatchObject({ ajustesNaoImplantados: true })
    } finally {
      Object.assign(LIST_ITEM, { composeOverrides: undefined, deployedComposeOverrides: undefined })
    }

    await run('update_environment', { environment: 'loja', composeOverrides: saved })
    expect(mocks.updateEnvironment).toHaveBeenLastCalledWith('e1', expect.objectContaining({ composeOverrides: saved }), 'local')
    mocks.envs = [{ ...mocks.envs[0]!, composeOverrides: saved }]
    await run('update_environment', { environment: 'loja', ports: [9090] })
    expect(mocks.updateEnvironment).toHaveBeenLastCalledWith('e1', expect.objectContaining({ composeOverrides: saved }), 'local')
    await run('update_environment', { environment: 'loja', composeOverrides: null })
    expect(mocks.updateEnvironment).toHaveBeenLastCalledWith('e1', expect.objectContaining({ composeOverrides: null }), 'local')
    // A mesma validação da tela: chave no guiado e no YAML avançado é recusada.
    expect(() => find('update_environment').input.parse({ environment: 'loja', composeOverrides: { services: [app], yaml: 'app:\n  image: outra\n' } })).toThrow(/bloco guiado e no YAML avançado/)

    // Card e histórico (redact): sem os valores do environment, dos labels e do YAML avançado; chaves e tags ficam.
    const secret = { services: [{ ...app, labels: [{ key: 'traefik.auth', value: 'user:hash-secreto' }] }], yaml: 'worker:\n  extra_hosts: !override\n    - "db:10.0.0.9"\n  stop_signal: SIGINT-secreto\n' }
    for (const name of ['create_environment', 'update_environment']) {
      const redacted = JSON.stringify(find(name).redact!({ environment: 'loja', name: 'Nova', centralId: 'c1', composeOverrides: secret } as never))
      for (const value of ['texto', 'hash-secreto', '10.0.0.9', 'SIGINT-secreto']) expect(redacted).not.toContain(value)
      expect(redacted).toContain('traefik.auth')
      expect(redacted).toContain('stop_signal')
      expect(redacted).toContain('!override')
    }

    await run('create_environment', { name: 'Nova', centralId: 'c1', composeOverrides: saved })
    expect(mocks.createEnvironment).toHaveBeenLastCalledWith(expect.objectContaining({ composeOverrides: saved }), 'local')
    await run('create_environment', { name: 'Outra', centralId: 'c1' })
    expect(mocks.createEnvironment).toHaveBeenLastCalledWith(expect.objectContaining({ composeOverrides: null }), 'local')
  })

  it('regressão (F1): reenviar a configuração do get_environment com só a imagem trocada mantém os valores salvos (nunca grava [valor oculto])', async () => {
    const app = { service: 'app', image: 'nginx:1.27', command: null, entrypoint: null, environment: [{ key: 'DB_PASS', value: 'senha-real' }], labels: [{ key: 'traefik.auth', value: 'user:hash-real' }], ports: null, volumes: null, restart: null, healthcheck: null, dependsOn: null }
    const saved = { services: [app], yaml: 'worker:\n  stop_signal: SIGINT-real\n' }
    Object.assign(LIST_ITEM, { composeOverrides: saved, deployedComposeOverrides: null })
    const before = mocks.envs
    mocks.envs = [{ ...mocks.envs[0]!, composeOverrides: saved }]
    try {
      const detail = (await run('get_environment', { environment: 'loja' })) as { ajustesDosServicos: { configuracao: typeof saved } }
      const sent = structuredClone(detail.ajustesDosServicos.configuracao)
      expect(JSON.stringify(sent)).not.toMatch(/senha-real|hash-real|SIGINT-real/)
      sent.services[0]!.image = 'nginx:1.28'
      await run('update_environment', { environment: 'loja', composeOverrides: sent })
      expect(mocks.updateEnvironment).toHaveBeenLastCalledWith('e1', expect.objectContaining({ composeOverrides: { services: [{ ...app, image: 'nginx:1.28' }], yaml: saved.yaml } }), 'local')
      expect(JSON.stringify(mocks.updateEnvironment.mock.calls.at(-1))).not.toContain('[valor oculto]')

      // Chave nova com [valor oculto] (sem valor salvo) e YAML mascarado alterado: recusa com o que fazer.
      const unknown = structuredClone(sent)
      unknown.services[0]!.environment!.push({ key: 'NOVA', value: '[valor oculto]' })
      await expect(run('update_environment', { environment: 'loja', composeOverrides: unknown })).rejects.toThrow(/NOVA do serviço app veio como \[valor oculto\]/)
      const changedYaml = { ...structuredClone(sent), yaml: `${sent.yaml}  init: true\n` }
      await expect(run('update_environment', { environment: 'loja', composeOverrides: changedYaml })).rejects.toThrow(/YAML avançado veio com \[valor oculto\]/)
      await expect(run('create_environment', { name: 'Nova', centralId: 'c1', composeOverrides: sent })).rejects.toThrow(/não há valor salvo para manter/)
    } finally {
      Object.assign(LIST_ITEM, { composeOverrides: undefined, deployedComposeOverrides: undefined })
      mocks.envs = before
    }
  })

  it('regressão (F2): o YAML avançado mascarado sai sem os comentários (podem guardar segredo)', async () => {
    const yaml = '# POSTGRES_PASSWORD: abc123\nworker: # token-xyz\n  # senha-velha\n  stop_signal: SIGINT # sinal-secreto\n'
    const overrides = { services: [], yaml }
    Object.assign(LIST_ITEM, { composeOverrides: overrides, deployedComposeOverrides: null })
    try {
      const detail = JSON.stringify(await run('get_environment', { environment: 'loja' }))
      for (const value of ['abc123', 'POSTGRES_PASSWORD', 'token-xyz', 'senha-velha', 'sinal-secreto', 'SIGINT']) expect(detail).not.toContain(value)
      expect(detail).toContain('stop_signal')
      const redacted = JSON.stringify(find('update_environment').redact!({ environment: 'loja', composeOverrides: overrides } as never))
      expect(redacted).not.toMatch(/abc123|token-xyz|senha-velha|sinal-secreto/)
    } finally {
      Object.assign(LIST_ITEM, { composeOverrides: undefined, deployedComposeOverrides: undefined })
    }
  })

  it('deploy volta na hora com o id e pede o aviso na sessão; adotado não aceita outra ref', async () => {
    const out = await run('deploy_environment', { environment: 'loja' })
    expect(out).toMatchObject({ deployId: 'd1', status: 'running', ref: 'main' })
    expect(mocks.runEnvironmentAction).toHaveBeenCalledWith('e1', { action: 'deploy', ref: '' }, 'local', 'host-runner', { notifyOpexSessionId: 's1' })
    await expect(run('deploy_environment', { environment: 'crm', ref: 'dev' })).rejects.toThrow(/adotado/)
    await expect(run('deploy_environment', { environment: 'minio', ref: 'dev' })).rejects.toThrow(/Só a origem central aceita outra ref/)
  })

  it('compose gerenciado (OPE-191): cria com o YAML (v1), exige o compose e edita só projeto e serviços', async () => {
    const compose = 'services:\n  minio:\n    image: minio/minio\n'
    const out = await run('create_environment', { name: 'MinIO', kind: 'managed', compose })
    expect(out).toMatchObject({ slug: 'minio', compose: 'v1' })
    expect(mocks.createEnvironment).toHaveBeenCalledWith(expect.objectContaining({ slug: 'minio', compose, source: { kind: 'managed', projectName: 'minio', services: [], composeVersion: 1 } }), 'local')
    expect(find('create_environment').summarize!({ name: 'MinIO', kind: 'managed', compose } as never)).toBe('Criar o ambiente MinIO (compose gerenciado v1)')
    await expect(run('create_environment', { name: 'MinIO', kind: 'managed' })).rejects.toThrow(/exige o `compose`/)
    await expect(run('create_environment', { name: 'MinIO', kind: 'managed', compose, centralId: 'c1' })).rejects.toThrow(/não se aplicam/)
    await expect(run('create_environment', { name: 'Loja' })).rejects.toThrow(/centralId/)

    await run('update_environment', { environment: 'minio', projectName: 'minio-2', services: ['minio'] })
    expect(mocks.updateEnvironment).toHaveBeenCalledWith('e3', expect.objectContaining({ source: { kind: 'managed', projectName: 'minio-2', services: ['minio'], composeVersion: 2 } }), 'local')
    await expect(run('update_environment', { environment: 'minio', ref: 'main' })).rejects.toThrow(/Compose gerenciado/)
  })

  it('compose gerenciado na saída: origem com a revisão vigente, a implantada e o aviso de compose novo', async () => {
    const { environmentRow, deployView } = await import('@/features/environments/opex-format')
    const env = { id: 'e3', name: 'MinIO', slug: 'minio', source: { kind: 'managed', projectName: 'minio', services: [], composeVersion: 3 }, envKeys: [], ports: [], healthUrl: null, buildOn: 'server', runOn: 'server', deployedOn: { buildOn: 'server', runOn: 'server' }, deployedVersion: null, deployedComposeVersion: 2, lastDeploy: null, services: [], createdAt: '', updatedAt: '' } as const
    expect(environmentRow(env as never)).toMatchObject({ origem: 'gerenciado (v3)', composeImplantado: 'v2', composeNaoImplantado: true })
    expect(deployView({ id: 'd', kind: 'deploy', status: 'success', ref: null, commit: null, buildOn: 'server', runOn: 'server', error: null, startedAt: '', finishedAt: null, durationMs: null, version: null, skipBuild: false, resumed: false, composeVersion: 2 })).toMatchObject({ compose: 'v2' })
  })

  it('erro legível: ambiente desconhecido', async () => {
    const missing = await run('stop_environment', { environment: 'nada' }).catch((error: unknown) => toolErrorMessage(error))
    expect(missing).toContain('Ambiente "nada" não encontrado')
    expect(mocks.runEnvironmentAction).not.toHaveBeenCalled()
  })

  it('logs sem códigos ANSI e fim do log do deploy', async () => {
    const logs = (await run('get_environment_logs', { environment: 'loja', lines: 1 })) as { linhas: string }
    expect(logs.linhas).toBe('app | linha 2')
    mocks.getDeploy.mockResolvedValueOnce({ id: 'd1', environmentId: 'e1', kind: 'deploy', status: 'failed', ref: 'main', commit: 'abcdef1234567890', buildOn: 'server', runOn: 'server', error: 'build falhou', startedAt: '', finishedAt: '', durationMs: 65_000, version: null, skipBuild: false, resumed: false, log: 'a\nb\n\u001b[31m✖ build falhou\u001b[0m\n' })
    const deploy = (await run('get_environment_deploy', { deployId: 'd1', tailLines: 2 })) as Record<string, unknown>
    expect(deploy).toMatchObject({ resultado: 'Falhou', duracao: '1 min 05 s', refCommit: 'main @ abcdef123456', log: 'b\n✖ build falhou', erro: 'build falhou' })
  })

  it('limpeza do registry roda em segundo plano e avisa a sessão', async () => {
    const out = await run('clean_environments_registry', {})
    expect(out).toMatchObject({ status: 'running' })
    await vi.waitFor(() => expect(mocks.notifyRegistry).toHaveBeenCalledWith('s1', { ok: true, message: '2 tag(s) apagada(s)' }))
  })

  it('sem conversa (token de sistema): deploy e limpeza do registry não avisam sessão alguma', async () => {
    const tokenContext = { sessionId: '', actorId: 'local', origin: { kind: 'api-token', tokenId: 't1', nome: 'Automação', prefixo: 'mt_sys_AbCdEfGh' } }
    await find('deploy_environment').execute(find('deploy_environment').input.parse({ environment: 'loja' }), tokenContext)
    expect(mocks.runEnvironmentAction).toHaveBeenCalledWith('e1', { action: 'deploy', ref: '' }, 'local', 'host-runner', { notifyOpexSessionId: null })
    const out = await find('clean_environments_registry').execute({}, tokenContext)
    expect(out).toMatchObject({ status: 'running', nota: 'Limpeza em andamento em segundo plano.' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.notifyRegistry).not.toHaveBeenCalled()
  })
})

describe('OPE-241: servidores pelas ferramentas', () => {
  it('get_environments_settings lista os servidores sem segredos (só se há credencial e a impressão da chave)', async () => {
    const out = (await run('get_environments_settings', {})) as { servidores: Record<string, unknown>[] }
    expect(out.servidores[0]).toMatchObject({ nome: 'Servidor do Opex', padrao: true, prontidao: 'ready', credencial: { tipo: 'chave', chaveDefinida: true, senhaDefinida: false }, ambientes: ['Loja'] })
    const one = (await run('get_environments_settings', { server: 'opex' })) as Record<string, unknown>
    expect(one).toMatchObject({ servidor: { id: 'srv-opex' }, registry: { running: true } })
  })

  it('update_environments_settings aceita segredos, é destrutiva e mascara a chave no card e na confirmação', async () => {
    const tool = find('update_environments_settings')
    expect(tool.risk).toBe('destructive')
    const input = tool.input.parse({ privateKey: ED25519_PRIVATE, password: 'segredo-da-senha', keepTags: 7 }) as Record<string, unknown>
    expect(JSON.stringify(tool.redact!(input as never))).not.toMatch(/PRIVATE KEY|segredo-da-senha/)
    expect(tool.redact!(input as never)).toMatchObject({ privateKey: '[valor oculto]', password: '[valor oculto]', keepTags: 7 })
    const summary = tool.summarize!(input as never)
    expect(summary).toContain('chave privada nova (ed25519 SHA256:+bl1FI/eZiCmpw5kfB0fdkP3nXCTaxRI8v4RGC793j8)')
    expect(summary).toContain('senha nova')
    expect(summary).not.toMatch(/PRIVATE KEY|segredo-da-senha/)
    const out = (await tool.execute(input, context)) as Record<string, unknown>
    expect(mocks.updateServer).toHaveBeenCalledWith('srv-opex', expect.objectContaining({ privateKey: ED25519_PRIVATE, password: 'segredo-da-senha', settings: expect.objectContaining({ keepTags: 7 }) }), 'local')
    expect(JSON.stringify(out)).not.toMatch(/PRIVATE KEY|segredo-da-senha/)
  })

  it('sem segredo no patch grava só os campos públicos; mudar o host avisa que a identidade foi limpa', async () => {
    mocks.updateServer.mockResolvedValueOnce({ ...SERVER, host: '10.0.0.2', hostFingerprint: null } as never)
    const out = (await run('update_environments_settings', { host: '10.0.0.2' })) as Record<string, unknown>
    const sent = mocks.updateServer.mock.calls.at(-1)![1] as Record<string, unknown>
    expect(sent).toMatchObject({ host: '10.0.0.2', privateKey: undefined, password: undefined, passphrase: undefined })
    expect(out.nota).toMatch(/identidade confiada foi limpa/)
  })

  it('chave pública pela ferramenta é recusada com a mensagem', async () => {
    await expect(run('update_environments_settings', { privateKey: ED25519_PUBLIC })).rejects.toThrow(/\.pub/)
  })
})

describe('OPE-242: servidores pelas ferramentas dos ambientes', () => {
  const REMOTE = 'a'.repeat(24)

  it('mover para outro servidor leva o servidor e a escolha da origem; o resumo da confirmação diz a escolha', async () => {
    const summary = (find('move_environment').summarize as (input: unknown) => string)({ environment: 'loja', buildOn: 'server', runOn: 'server', server: 'Produção', originCleanup: 'delete' })
    expect(summary).toContain('para o servidor Produção')
    expect(summary).toContain('apagar os volumes e a pasta no servidor de origem')
    await run('move_environment', { environment: 'loja', buildOn: 'server', runOn: 'server', server: 'Produção', originCleanup: 'keep', originServer: 'opex' })
    expect(mocks.runEnvironmentAction).toHaveBeenCalledWith('e1', { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, originCleanup: 'keep', expectedOriginServerId: null, expectedServerId: REMOTE }, 'local', 'host-runner', expect.anything())
    expect(find('move_environment').input.parse({ environment: 'loja', buildOn: 'server', runOn: 'server' })).toBeTruthy()
  })

  it('a descrição do mover e do deploy manda perguntar ao dono sobre a origem', () => {
    for (const name of ['move_environment', 'deploy_environment']) expect((find(name) as unknown as { description: string }).description).toMatch(/pergunte ao dono|PERGUNTE ao dono/i)
  })

  it('deploy repassa a escolha da origem (troca de servidor salva no Editar)', async () => {
    await run('deploy_environment', { environment: 'loja', originCleanup: 'delete', originServer: 'opex', server: 'Produção' })
    expect(mocks.runEnvironmentAction).toHaveBeenCalledWith('e1', { action: 'deploy', ref: '', originCleanup: 'delete', expectedOriginServerId: null, expectedServerId: REMOTE }, 'local', 'host-runner', expect.anything())
    // F3: a escolha sem a origem que o dono viu não vale.
    mocks.runEnvironmentAction.mockClear()
    await expect(run('deploy_environment', { environment: 'loja', originCleanup: 'delete' })).rejects.toMatchObject({ code: 'ENVIRONMENT_ORIGIN_CHOICE_REQUIRED' })
    expect(mocks.runEnvironmentAction).not.toHaveBeenCalled()
  })

  it('criar num servidor pelo nome; "opex" grava sem servidor (o padrão)', async () => {
    await run('create_environment', { name: 'Nova', centralId: 'c1', server: 'Produção', codeDelivery: 'clone' })
    expect(mocks.createEnvironment).toHaveBeenLastCalledWith(expect.objectContaining({ serverId: REMOTE, codeDelivery: 'clone' }), 'local')
    await run('create_environment', { name: 'Outra', centralId: 'c1', server: 'opex' })
    expect(mocks.createEnvironment).toHaveBeenLastCalledWith(expect.objectContaining({ serverId: null }), 'local')
  })

  it('run_server_command: destrutiva, pede confirmação e chama o serviço com o servidor e o prazo', async () => {
    const tool = find('run_server_command')
    expect(tool.risk).toBe('destructive')
    expect(needsConfirmation(tool as never)).toBe(true)
    const result = await run('run_server_command', { server: 'Produção', command: 'docker ps' })
    expect(mocks.runServerCommand).toHaveBeenCalledWith('Produção', 'docker ps', 120, 'local')
    expect(result).toMatchObject({ servidor: 'Produção', saida: 'ok' })
  })

  it('o builder de outro servidor pelo `server`', async () => {
    mocks.builderStatus.mockResolvedValue({ config: null, suggested: { name: 'b', memoryGb: null, cpus: null, swapGb: null, useAsDefault: false, allowNetworkHost: false }, status: 'running', notices: [] })
    await run('get_environments_builder', { server: 'Produção' }).catch(() => undefined)
    expect(mocks.builderStatus).toHaveBeenCalledWith('host-runner', REMOTE)
  })
})
