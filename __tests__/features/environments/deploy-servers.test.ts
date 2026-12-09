import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostResult, HostRunOptions } from '@/features/local-docker/server/shell'

/** OPE-242: ambientes em outros servidores — executor do servidor, modos do código e mover entre servidores (pergunta da origem). */

const REMOTE = 'a'.repeat(24)
const OTHER = 'b'.repeat(24)
const SHA = 'c'.repeat(40)

const mocks = vi.hoisted(() => ({
  token: 'ghp_segredo' as string | null,
  transfer: vi.fn<(input: { serverId: string; sha: string; onProgress?: (bytes: number) => void }) => Promise<{ bytes: number }>>(async () => ({ bytes: 2048 })),
  audit: vi.fn<(entry: { depois?: Record<string, unknown> }) => Promise<undefined>>(async () => undefined),
  queues: [] as (string | undefined)[],
}))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.audit, AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', CRIAR: 'CRIAR' } }))
vi.mock('@/lib/crypto/secretBox', () => ({ encryptSecret: (plain: string) => ({ v: 1, c: plain }), decryptSecret: (box: { c: string }) => box.c }))
vi.mock('@/features/environments/server/models', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { Environment: memoryModel(), EnvironmentDeploy: memoryModel(), EnvironmentComposeVersion: memoryModel(), EnvironmentsState: memoryModel(), EnvironmentServer: memoryModel(), environmentsDb: async () => {} }
})
vi.mock('@/features/environments/server/settings', async () => {
  const { DEFAULT_ENVIRONMENTS_SETTINGS } = await import('@/features/environments/schemas')
  const targets = { server: { machine: 'server', context: 'ctx', builder: 'bld' }, pc: { machine: 'pc', context: 'ctx', builder: 'bld' } }
  return {
    envLog: { info: vi.fn(), warn: vi.fn() },
    runEnvHost: vi.fn(),
    publishEnvironment: vi.fn(async () => {}),
    loadEnvironmentsSettings: async () => DEFAULT_ENVIRONMENTS_SETTINGS,
    deployRunner: async (run: unknown) => ({ run, destination: null }),
    machineAccess: async () => ({ targets, pcAvailable: true, pcReason: null, serverAvailable: true, serverReason: null, serverId: 'opex-id' }),
  }
})
vi.mock('@/features/agentic/server/centrals', () => ({
  loadCentral: async () => ({ doc: { projectId: 'p1' }, config: { sessionDirectory: '/home/u/loja' } }),
  repoForProject: async () => ({ repo: 'acme/loja', repoUrl: 'https://github.com/acme/loja', sigla: 'LOJ' }),
}))
vi.mock('@/features/agentic/server/build-queue', () => ({
  runExclusiveBuild: async <T,>(run: () => Promise<T>, options?: { queue?: string }) => {
    mocks.queues.push(options?.queue)
    return run()
  },
}))
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({ token: mocks.token }) }))
vi.mock('@/features/environments/server/code-transfer', () => ({ transferCentralCode: mocks.transfer, formatBytes: (bytes: number) => `${bytes} B` }))
vi.mock('@/lib/db/models/Agentic', () => ({ AgenticWorkbench: {} }))
vi.mock('@/features/local-docker/server/models', () => ({ LocalDockerPreview: {} }))
vi.mock('@/features/opex-agent/server/runner', () => ({ queueFollowUp: vi.fn() }))
vi.mock('@/features/opex-agent/server/watch-events', () => ({ watchDeployFinished: vi.fn(async () => {}) }))

import { Environment, EnvironmentDeploy, EnvironmentServer } from '@/features/environments/server/models'
import { GITHUB_TOKEN_MISSING, linkEnvironmentVolumes, runEnvironmentAction, startDeploy } from '@/features/environments/server/deploy'
import { createEnvironment, deploySummary, updateEnvironment } from '@/features/environments/server/service'
import { pendingIdOf } from '@/features/environments/server/unclaimed-volumes'
import type { IEnvironmentDeploy } from '@/features/environments/server/models'
import { linkVolumesSchema, type EnvironmentInput } from '@/features/environments/schemas'

const envs = Environment as unknown as { docs: Record<string, unknown>[] }
const deploys = EnvironmentDeploy as unknown as { docs: Record<string, unknown>[] }
const servers = EnvironmentServer as unknown as { docs: Record<string, unknown>[] }

const CONFIG = JSON.stringify({ services: { app: { build: { context: '.' } }, db: { image: 'mongo:7' } }, volumes: { db: { name: 'loja_db' } } })

/** Um servidor (Docker) simulado: os comandos que rodaram nele e as opções de cada um. */
function host(name: string, options: { fail?: string; owners?: string[]; mounted?: string[] } = {}) {
  const calls: { command: string; options?: HostRunOptions }[] = []
  const run = vi.fn(async (command: string, _timeout?: number, opts?: HostRunOptions): Promise<HostResult> => {
    calls.push({ command, options: opts })
    if (options.fail && command.includes(options.fail)) return { exitCode: 1, output: `erro em ${name}` }
    // Dono do projeto do Compose de mesmo nome (F4): a pasta esperada e a de cada container.
    // Volumes montados pelos containers do ambiente na origem (F10).
    if (command.includes('@@opex-mounted')) return { exitCode: 0, output: (options.mounted ?? []).map((line) => `@@opex-mounted ${line}`).join('\n') }
    if (command.includes('@@opex-want')) return { exitCode: 0, output: ['@@opex-want $HOME/opex-envs/loja', ...(options.owners ?? [])].join('\n') }
    if (command.includes('config --no-env-resolution --no-interpolate')) return { exitCode: 0, output: JSON.stringify({ services: { app: {} } }) }
    if (command.includes('rev-parse --verify')) return { exitCode: 0, output: SHA }
    if (command.includes('rev-parse --short=12')) return { exitCode: 0, output: 'abc123def456' }
    // Identidade do local dos jobs (OPE-265): a reserva de uma ação grava antes do disparo.
    if (command.startsWith('machine=$(cat /etc/machine-id)')) return { exitCode: 0, output: `${'a'.repeat(64)}  -` }
    if (command.includes('config --format json')) return { exitCode: 0, output: CONFIG }
    if (command.includes('docker image inspect')) return { exitCode: 0, output: 'missing' }
    if (command.includes('package.json')) return { exitCode: 0, output: '{"version":"1.0.0"}' }
    return { exitCode: 0, output: '' }
  })
  return { run, calls, commands: () => calls.map((call) => call.command) }
}

const remoteServer = (id: string, name: string) => ({ _id: id, kind: 'custom', name, host: `${name.toLowerCase()}.example`, port: 22, username: 'deploy', authKind: 'key', privateKey: { v: 1, c: 'k' }, password: null, passphrase: null, hostFingerprint: 'SHA256:x', hostKeyMismatch: null, settings: { baseDir: 'opex-envs', registryPort: 5050, keepTags: 5, portLinkHost: '' } })

const input = (overrides: Partial<EnvironmentInput> = {}): EnvironmentInput => ({
  name: 'Loja',
  slug: 'loja',
  source: { kind: 'central', centralId: 'c1', ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'loja' },
  env: [],
  ports: [],
  healthUrl: '',
  buildOn: 'server',
  runOn: 'server',
  limits: { mode: 'shared', memoryGb: null, cpus: null, swapGb: null },
  composeOverrides: null,
  ...overrides,
})

let opex: ReturnType<typeof host>
let remote: ReturnType<typeof host>
let other: ReturnType<typeof host>
/** A escolha da origem com a origem (o Servidor do Opex) e o destino que a pessoa viu (OPE-242, F3). */
const confirm = (originCleanup: 'keep' | 'delete', to: string | null, from: string | null = null) => ({ originCleanup, expectedOriginServerId: from, expectedServerId: to })
const runners = () => ({ forServer: (id: string | null) => (id === REMOTE ? remote.run : id === OTHER ? other.run : opex.run) })

beforeEach(() => {
  vi.clearAllMocks()
  envs.docs.length = 0
  deploys.docs.length = 0
  servers.docs.length = 0
  servers.docs.push(remoteServer(REMOTE, 'Produção'), remoteServer(OTHER, 'Homologação'))
  mocks.token = 'ghp_segredo'
  mocks.queues = []
  opex = host('opex')
  remote = host('produção')
  other = host('homologação')
})

describe('servidor remoto', () => {
  it('build e execução rodam no executor do servidor, na fila dele; deployedOn grava o servidor', async () => {
    const env = await createEnvironment(input({ serverId: REMOTE }), 'local')
    await startDeploy(String(env._id), 'local', { kind: 'deploy', run: runners(), wait: true })
    expect(deploys.docs[0]).toMatchObject({ status: 'success', serverId: REMOTE })
    expect(remote.commands().some((command) => command.includes('up -d'))).toBe(true)
    expect(opex.commands().some((command) => command.includes('up -d'))).toBe(false)
    expect(mocks.queues).toContain(`server:${REMOTE}`)
    expect(envs.docs[0]!.deployedOn).toEqual({ buildOn: 'server', runOn: 'server', serverId: REMOTE })
  })

  it('o PC num servidor remoto é recusado com o motivo (chega na OPE-243)', async () => {
    await expect(createEnvironment(input({ serverId: REMOTE, runOn: 'pc' }), 'local')).rejects.toMatchObject({ status: 422, code: 'ENVIRONMENT_INVALID_PLACEMENT' })
  })

  it('Transferir: resolve a ref no Opex, transfere e aplica no servidor; o log diz o modo e o tamanho', async () => {
    const env = await createEnvironment(input({ serverId: REMOTE }), 'local')
    await startDeploy(String(env._id), 'local', { kind: 'deploy', run: runners(), wait: true })
    expect(opex.commands().some((command) => command.includes('fetch origin') && command.includes('/home/u/loja'))).toBe(true)
    expect(mocks.transfer).toHaveBeenCalledWith(expect.objectContaining({ serverId: REMOTE, sha: SHA }))
    expect(remote.commands().some((command) => command.includes('environments-code') && command.includes('comm -z -23'))).toBe(true)
    const log = String(deploys.docs[0]!.log)
    expect(log).toContain('Código: transferido pelo Opex')
    expect(log).toContain('Código transferido: 2048 B')
  })

  it('Clonar: o token vai só pela entrada padrão (secretEnv), nunca no comando nem no log, e sem modo destacado', async () => {
    const env = await createEnvironment(input({ serverId: REMOTE, codeDelivery: 'clone' }), 'local')
    await startDeploy(String(env._id), 'local', { kind: 'deploy', run: runners(), wait: true })
    const clone = remote.calls.find((call) => call.command.includes('fetch origin --prune'))!
    expect(clone.options?.secretEnv).toEqual({ OPEX_GIT_TOKEN: 'ghp_segredo' })
    expect(clone.options?.detached).toBeUndefined()
    expect(clone.command).not.toContain('ghp_segredo')
    expect(clone.command).toContain('https://github.com/acme/loja.git')
    expect(String(deploys.docs[0]!.log)).toContain('Código: clonado no servidor Produção')
    expect(String(deploys.docs[0]!.log)).not.toContain('ghp_segredo')
    expect(mocks.transfer).not.toHaveBeenCalled()
  })

  it('Clonar sem token do GitHub: falha com o que fazer', async () => {
    mocks.token = null
    const env = await createEnvironment(input({ serverId: REMOTE, codeDelivery: 'clone' }), 'local')
    await startDeploy(String(env._id), 'local', { kind: 'deploy', run: runners(), wait: true })
    expect(deploys.docs[0]).toMatchObject({ status: 'failed', error: GITHUB_TOKEN_MISSING })
  })
})

describe('mover entre servidores: a pergunta da origem (D5)', () => {
  /** Ambiente implantado no Servidor do Opex (sem portas = sobe no destino e depois derruba a origem). */
  async function deployedOnOpex(overrides: Partial<EnvironmentInput> = {}) {
    const env = await createEnvironment(input(overrides), 'local')
    envs.docs[0]!.deployedOn = { buildOn: 'server', runOn: 'server', serverId: null }
    return String(env._id)
  }

  it('sem a escolha: 422 ENVIRONMENT_ORIGIN_CHOICE_REQUIRED, sem criar o deploy nem mexer no ambiente', async () => {
    const id = await deployedOnOpex()
    await expect(runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE }, 'local', runners())).rejects.toMatchObject({ status: 422, code: 'ENVIRONMENT_ORIGIN_CHOICE_REQUIRED' })
    expect(deploys.docs).toHaveLength(0)
    expect(envs.docs[0]!.serverId ?? null).toBeNull()
  })

  it('Manter: sobe no destino, derruba a origem sem -v e nada é apagado lá', async () => {
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await vi.waitFor(() => expect(deploys.docs[0]!.status).not.toBe('running'))
    expect(deploys.docs[0]).toMatchObject({ status: 'success', serverId: REMOTE, fromServerId: null, originCleanup: 'keep' })
    const down = opex.commands().filter((command) => command.includes(' down --remove-orphans'))
    expect(down).toHaveLength(1)
    expect(down[0]).not.toContain(' -v')
    expect(opex.commands().some((command) => command.includes('rm -rf') && command.includes('opex-envs'))).toBe(false)
    expect(String(deploys.docs[0]!.log)).toContain('Volumes e pasta mantidos em Servidor do Opex')
    expect(envs.docs[0]!.deployedOn).toEqual({ buildOn: 'server', runOn: 'server', serverId: REMOTE })
    expect(mocks.audit.mock.calls.some(([entry]) => entry.depois?.dadosDaOrigem === 'manter')).toBe(true)
  })

  it('Apagar: a limpeza (down -v e a pasta) roda na origem só depois do sucesso no destino', async () => {
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('delete', REMOTE) }, 'local', runners())
    await vi.waitFor(() => expect(deploys.docs[0]!.status).not.toBe('running'))
    expect(deploys.docs[0]).toMatchObject({ status: 'success', originCleanup: 'delete' })
    const cleanup = opex.commands().find((command) => command.includes('down --remove-orphans -v'))!
    expect(cleanup).toContain('environments-deployed')
    expect(cleanup).toContain('environments-code')
    // Nenhuma limpeza no destino.
    expect(remote.commands().some((command) => command.includes('down --remove-orphans -v'))).toBe(false)
    expect(String(deploys.docs[0]!.log)).toContain('Limpando a origem (Servidor do Opex)')
  })

  it('Apagar com o deploy falho: nada é apagado na origem e o log diz isso', async () => {
    remote = host('produção', { fail: 'up -d' })
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('delete', REMOTE) }, 'local', runners())
    await vi.waitFor(() => expect(deploys.docs[0]!.status).not.toBe('running'))
    expect(deploys.docs[0]!.status).toBe('failed')
    expect(opex.commands().some((command) => command.includes(' -v'))).toBe(false)
    expect(String(deploys.docs[0]!.log)).toContain('nada foi apagado em Servidor do Opex')
  })

  it('Apagar com a limpeza falha: o deploy conclui assim mesmo, com o aviso', async () => {
    opex = host('opex', { fail: 'down --remove-orphans -v' })
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('delete', REMOTE) }, 'local', runners())
    await vi.waitFor(() => expect(deploys.docs[0]!.status).not.toBe('running'))
    expect(deploys.docs[0]!.status).toBe('success')
    expect(String(deploys.docs[0]!.log)).toContain('o que não foi apagado continua na origem')
  })

  it('com portas: derruba na origem (no executor da origem) antes de subir no destino', async () => {
    const id = await deployedOnOpex({ ports: [4100] })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await vi.waitFor(() => expect(deploys.docs[0]!.status).not.toBe('running'))
    expect(opex.commands().some((command) => command.includes(' down --remove-orphans'))).toBe(true)
    expect(String(deploys.docs[0]!.log)).toMatch(/derrubando no Servidor do Opex antes/)
  })

  it('troca salva no Editar: o próximo Deploy exige a escolha e então move', async () => {
    const id = await deployedOnOpex()
    await updateEnvironment(id, input({ serverId: OTHER }), 'local')
    await expect(startDeploy(id, 'local', { kind: 'deploy', run: runners(), wait: true })).rejects.toMatchObject({ code: 'ENVIRONMENT_ORIGIN_CHOICE_REQUIRED' })
    await startDeploy(id, 'local', { kind: 'deploy', run: runners(), wait: true, ...confirm('keep', OTHER) })
    expect(deploys.docs[0]).toMatchObject({ status: 'success', serverId: OTHER })
    expect(other.commands().some((command) => command.includes('up -d'))).toBe(true)
  })

  it('trocar só de máquina no mesmo servidor não pergunta nada', async () => {
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'pc', runOn: 'server' }, 'local', runners())
    await vi.waitFor(() => expect(deploys.docs[0]!.status).not.toBe('running'))
    expect(deploys.docs[0]!.originCleanup ?? null).toBeNull()
  })

  it('adotado não troca de servidor', async () => {
    const env = await createEnvironment(input({ source: { kind: 'adopted', machine: 'server', workingDir: '/srv/x', configFiles: ['/srv/x/docker-compose.yml'], projectName: 'x', git: false, pullOnRedeploy: false } }), 'local')
    await expect(updateEnvironment(String(env._id), input({ serverId: REMOTE, source: { kind: 'adopted', machine: 'server', workingDir: '/srv/x', configFiles: ['/srv/x/docker-compose.yml'], projectName: 'x', git: false, pullOnRedeploy: false } }), 'local')).rejects.toMatchObject({ code: 'ENVIRONMENT_ADOPTED_SERVER_LOCKED' })
  })
})

describe('OPE-242, revisão: origem pendente, confirmação e projeto homônimo', () => {
  const HEALTH = 'http://localhost:4100/saude'
  async function deployedOnOpex(overrides: Partial<EnvironmentInput> = {}) {
    const env = await createEnvironment(input(overrides), 'local')
    envs.docs[0]!.deployedOn = { buildOn: 'server', runOn: 'server', serverId: null }
    return String(env._id)
  }
  const settle = async () => vi.waitFor(() => expect(deploys.docs.at(-1)!.status).not.toBe('running'))

  it('F2: a saúde do destino falha depois de subir: o destino vira o implantado e a origem fica pendente; o próximo deploy a derruba', async () => {
    remote = host('produção', { fail: 'localhost:4100/saude' })
    const id = await deployedOnOpex({ healthUrl: HEALTH })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('delete', REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs[0]!.status).toBe('failed')
    expect(opex.commands().some((command) => command.includes(' down --remove-orphans'))).toBe(false)
    expect(envs.docs[0]!.deployedOn).toMatchObject({ serverId: REMOTE })
    expect(envs.docs[0]!.pendingOrigin).toEqual({ serverId: null, runOn: 'server' })
    expect(String(deploys.docs[0]!.log)).toMatch(/continua rodando em Servidor do Opex/)
    // O próximo deploy (servidor salvo = o destino) ainda pergunta pela origem e a derruba.
    remote = host('produção')
    await expect(startDeploy(id, 'local', { kind: 'deploy', run: runners(), wait: true })).rejects.toMatchObject({ code: 'ENVIRONMENT_ORIGIN_CHOICE_REQUIRED' })
    await startDeploy(id, 'local', { kind: 'deploy', run: runners(), wait: true, ...confirm('keep', REMOTE) })
    expect(deploys.docs.at(-1)!.status).toBe('success')
    expect(opex.commands().some((command) => command.includes(' down --remove-orphans'))).toBe(true)
    expect(envs.docs[0]!.pendingOrigin).toBeNull()
  })

  it('F2: derrubar a origem falha: a origem fica pendente (nada se perde)', async () => {
    opex = host('opex', { fail: ' down --remove-orphans' })
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs[0]!.status).toBe('failed')
    expect(envs.docs[0]!.deployedOn).toMatchObject({ serverId: REMOTE })
    expect(envs.docs[0]!.pendingOrigin).toEqual({ serverId: null, runOn: 'server' })
  })

  it('F3: a escolha feita vendo outra origem ou outro destino \u00e9 recusada (409), sem deploy', async () => {
    const id = await deployedOnOpex()
    await expect(runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('delete', REMOTE, OTHER) }, 'local', runners())).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_ORIGIN_CHANGED' })
    await expect(runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('delete', OTHER) }, 'local', runners())).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_ORIGIN_CHANGED' })
    // Sem a origem e o destino vistos, a escolha sozinha n\u00e3o vale.
    await expect(runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, originCleanup: 'delete' }, 'local', runners())).rejects.toMatchObject({ code: 'ENVIRONMENT_ORIGIN_CHOICE_REQUIRED' })
    expect(deploys.docs).toHaveLength(0)
    expect(envs.docs[0]!.serverId ?? null).toBeNull()
  })

  it('F3: o ambiente gravado no meio (outra aba) invalida a confirma\u00e7\u00e3o: 409 na aceita\u00e7\u00e3o', async () => {
    const id = await deployedOnOpex()
    const original = (Environment as unknown as { updateOne: (...args: unknown[]) => Promise<{ matchedCount: number }> }).updateOne
    const spy = vi.spyOn(Environment as unknown as { updateOne: (...args: unknown[]) => Promise<{ matchedCount: number }> }, 'updateOne').mockImplementationOnce(async (filter: unknown, ...rest: unknown[]) => {
      // Outra aba grava antes da aceita\u00e7\u00e3o: o filtro pelo `updatedAt` lido n\u00e3o casa mais.
      envs.docs[0]!.updatedAt = new Date(Date.now() + 60_000)
      return original(filter, ...rest)
    })
    await expect(runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('delete', REMOTE) }, 'local', runners())).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_ORIGIN_CHANGED' })
    spy.mockRestore()
    expect(deploys.docs).toHaveLength(0)
  })

  it('F4: projeto do Compose hom\u00f4nimo de outra pasta no destino: o deploy para antes de mexer l\u00e1', async () => {
    remote = host('produ\u00e7\u00e3o', { owners: ['/srv/loja'] })
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs[0]).toMatchObject({ status: 'failed' })
    expect(String(deploys.docs[0]!.error)).toMatch(/outro projeto do Compose chamado loja \(\/srv\/loja\)/)
    expect(remote.commands().filter((command) => !command.includes('@@opex-want')).some((command) => command.includes('up -d') || command.includes('environments-code'))).toBe(false)
    expect(opex.commands().some((command) => command.includes(' down'))).toBe(false)
    expect(mocks.transfer).not.toHaveBeenCalled()
  })

  it('F2 (rodada 2): A \u2192 B com a sa\u00fade falhando e depois B \u2192 C: recusado (o ambiente roda em A e em B), nada se perde', async () => {
    remote = host('produ\u00e7\u00e3o', { fail: 'localhost:4100/saude' })
    const id = await deployedOnOpex({ healthUrl: HEALTH })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    expect(envs.docs[0]!.pendingOrigin).toEqual({ serverId: null, runOn: 'server' })
    await expect(runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: OTHER, ...confirm('keep', OTHER, REMOTE) }, 'local', runners())).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_PENDING_ORIGIN' })
    expect(deploys.docs).toHaveLength(1)
    expect(other.calls).toHaveLength(0)
    expect(envs.docs[0]).toMatchObject({ deployedOn: { serverId: REMOTE }, pendingOrigin: { serverId: null } })
    // Voltar para A (a origem pendente) derruba em B, onde est\u00e1 implantado.
    remote = host('produ\u00e7\u00e3o')
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: null, ...confirm('keep', null, REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs.at(-1)!.status).toBe('success')
    expect(remote.commands().some((command) => command.includes(' down --remove-orphans'))).toBe(true)
    expect(envs.docs[0]).toMatchObject({ deployedOn: { serverId: null }, pendingOrigin: null })
  })

  it('F4 (rodada 2): sem container, mas com um volume do projeto hom\u00f4nimo no destino: recusa', async () => {
    remote = host('produ\u00e7\u00e3o', { owners: ['@@opex-volume loja_db'] })
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs[0]).toMatchObject({ status: 'failed' })
    expect(String(deploys.docs[0]!.error)).toMatch(/volume loja_db/)
    expect(remote.commands().some((command) => command.includes('up -d'))).toBe(false)
  })

  it('F10: ida com "Manter" e volta: o volume legado que o ambiente montava na origem é reconhecido no retorno', async () => {
    // Antes da OPE-242 no Servidor do Opex, com loja_db sem o label do Opex.
    opex = host('opex', { mounted: ['loja_db 2025-01-01T00:00:00Z'], owners: ['@@opex-volume loja_db 2025-01-01T00:00:00Z'] })
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs[0]!.status).toBe('success')
    expect(envs.docs[0]!.ownedVolumes).toEqual([{ server: 'opex', name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }])
    // A volta para o Servidor do Opex (a origem de antes), onde loja_db ficou.
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: null, ...confirm('keep', null, REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs.at(-1)!.status).toBe('success')
    expect(envs.docs[0]!.deployedOn).toMatchObject({ serverId: null })
  })

  it('F10: Derrubar registra os volumes antes; Mover com "Manter" (sem containers) e a volta reconhece o volume', async () => {
    opex = host('opex', { mounted: ['loja_db 2025-01-01T00:00:00Z'] })
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'down' }, 'local', runners())
    expect(envs.docs[0]!.ownedVolumes).toEqual([{ server: 'opex', name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }])
    const mountedAt = opex.commands().findIndex((command) => command.includes('@@opex-mounted'))
    const downAt = opex.commands().findIndex((command) => command.includes(' down --remove-orphans'))
    expect(mountedAt).toBeGreaterThanOrEqual(0)
    expect(mountedAt).toBeLessThan(downAt)
    // Derrubado: nenhum container monta mais nada; o volume continua lá, sem o label do Opex.
    opex = host('opex', { owners: ['@@opex-volume loja_db 2025-01-01T00:00:00Z'] })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs[0]!.status).toBe('success')
    expect(envs.docs[0]!.ownedVolumes).toEqual([{ server: 'opex', name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }])
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: null, ...confirm('keep', null, REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs.at(-1)!.status).toBe('success')
  })

  it('F10: Derrubar com o Docker sem listar os volumes não derruba nada', async () => {
    opex = host('opex', { fail: '@@opex-mounted' })
    const id = await deployedOnOpex()
    await expect(runEnvironmentAction(id, { action: 'down' }, 'local', runners())).rejects.toMatchObject({ status: 502, message: expect.stringContaining('registrar os volumes') })
    expect(opex.commands().some((command) => command.includes(' down --remove-orphans'))).toBe(false)
  })

  it('F10: legado sem registro nem histórico (expirado): o deploy para, o dono vincula com confirmação e o próximo segue', async () => {
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    // Nenhum deploy antigo retido: só o volume legado no Servidor do Opex, sem label.
    opex = host('opex', { owners: ['@@opex-volume loja_db 2025-01-01T00:00:00Z'] })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: null, ...confirm('keep', null, REMOTE) }, 'local', runners())
    await settle()
    const stopped = deploys.docs.at(-1)!
    expect(stopped).toMatchObject({ status: 'failed', unclaimedVolumes: { server: 'opex', volumes: [{ name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }] } })
    expect(String(stopped.error)).toMatch(/Vincular volumes/)
    expect(opex.commands().some((command) => command.includes('up -d'))).toBe(false)
    await linkEnvironmentVolumes(id, String(stopped._id), 'local', runners(), shown(String(stopped._id), null))
    expect(envs.docs[0]!.ownedVolumes).toEqual([{ server: 'opex', name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }])
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ acao: 'vincular volumes', volumes: ['loja_db'] }) }))
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: null, ...confirm('keep', null, REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs.at(-1)!.status).toBe('success')
  })

  it('F10: vincular recusa volume recriado, containers ou volumes de outro projeto que apareceram depois', async () => {
    const id = await deployedOnOpex()
    remote = host('produção', { owners: ['@@opex-volume loja_db 2025-01-01T00:00:00Z'] })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    const deployId = String(deploys.docs.at(-1)!._id)
    remote = host('produção', { owners: ['@@opex-volume loja_db 2026-05-01T00:00:00Z'] })
    await expect(linkEnvironmentVolumes(id, deployId, 'local', runners(), shown(deployId, REMOTE))).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_VOLUMES_CHANGED', message: expect.stringContaining('mudaram desde o deploy') })
    remote = host('produção', { owners: ['/srv/loja', '@@opex-volume loja_db 2025-01-01T00:00:00Z'] })
    await expect(linkEnvironmentVolumes(id, deployId, 'local', runners(), shown(deployId, REMOTE))).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_VOLUMES_CHANGED', message: expect.stringContaining('outro projeto') })
    expect(envs.docs[0]!.ownedVolumes ?? []).toEqual([])
    // Um deploy que não parou por volumes sem dono não tem o que vincular.
    await expect(linkEnvironmentVolumes(id, String(deploys.docs[0]!._id === deployId ? 'f'.repeat(24) : deploys.docs[0]!._id), 'local', runners())).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_NO_UNCLAIMED_VOLUMES' })
  })

  it('F16: a confirmação vale só para a pendência vigente (o último deploy, no servidor e com os volumes mostrados)', async () => {
    const id = await deployedOnOpex()
    remote = host('produção', { owners: ['@@opex-volume loja_db 2025-01-01T00:00:00Z'] })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    const onB = String(deploys.docs.at(-1)!._id)
    // Outra aba: mover para C também para por um loja_db sem dono, lá.
    other = host('homologação', { owners: ['@@opex-volume loja_db 2025-02-01T00:00:00Z'] })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: OTHER, ...confirm('keep', OTHER) }, 'local', runners())
    await settle()
    const onC = String(deploys.docs.at(-1)!._id)
    expect(deploys.docs.at(-1)).toMatchObject({ unclaimedVolumes: { serverId: OTHER, serverName: 'Homologação' } })
    // A confirmação aberta para B não vincula nada, nem em B nem em C.
    await expect(linkEnvironmentVolumes(id, onB, 'local', runners(), shown(onB, REMOTE))).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_VOLUMES_CHANGED', message: expect.stringContaining('pendência de volumes mudou') })
    await expect(linkEnvironmentVolumes(id, onC, 'local', runners(), shown(onC, REMOTE))).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_VOLUMES_CHANGED' })
    await expect(linkEnvironmentVolumes(id, onC, 'local', runners())).rejects.toMatchObject({ status: 409, code: 'ENVIRONMENT_VOLUMES_CHANGED' })
    expect(envs.docs[0]!.ownedVolumes ?? []).toEqual([])
    // Confirmada de novo para C (o que o dono viu agora): vincula em C.
    await linkEnvironmentVolumes(id, onC, 'local', runners(), shown(onC, OTHER))
    expect(envs.docs[0]!.ownedVolumes).toEqual([{ server: OTHER, name: 'loja_db', createdAt: '2025-02-01T00:00:00Z' }])
  })

  /** O alvo que a confirmação mostrou: o servidor e o id da pendência daquele deploy (o conjunto inteiro). */
  const shown = (deployId: string, serverId: string | null) => ({ serverId, pendingId: String((deploys.docs.find((doc) => String(doc._id) === deployId)!.unclaimedVolumes as { id: string }).id) })

  /** Executor que roda `during` no meio do comando que casa com `match` (a espera pelo SSH). */
  const pauseOn = (target: ReturnType<typeof host>, match: string, during: () => Promise<unknown>) => {
    const impl = target.run.getMockImplementation()!
    let done = false
    target.run.mockImplementation(async (command: string, timeout?: number, options?: HostRunOptions) => {
      if (!done && command.includes(match)) {
        done = true
        await during()
      }
      return impl(command, timeout, options)
    })
  }

  it('F17: Derrubar em A grava no meio do Vincular em B: os registros de A e de B ficam', async () => {
    const id = await deployedOnOpex()
    remote = host('produção', { owners: ['@@opex-volume loja_db 2025-01-01T00:00:00Z'] })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    const onB = String(deploys.docs.at(-1)!._id)
    opex = host('opex', { mounted: ['loja_antigo 2024-01-01T00:00:00Z'] })
    pauseOn(remote, '@@opex-want', () => runEnvironmentAction(id, { action: 'down' }, 'local', runners()))
    await linkEnvironmentVolumes(id, onB, 'local', runners(), shown(onB, REMOTE))
    expect(envs.docs[0]!.ownedVolumes).toEqual(expect.arrayContaining([{ server: 'opex', name: 'loja_antigo', createdAt: '2024-01-01T00:00:00Z' }, { server: REMOTE, name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }]))
    expect(envs.docs[0]!.ownedVolumes).toHaveLength(2)
  })

  it('F17: Vincular em B grava no meio do Derrubar em A: os registros de A e de B ficam', async () => {
    const id = await deployedOnOpex()
    remote = host('produção', { owners: ['@@opex-volume loja_db 2025-01-01T00:00:00Z'] })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    const onB = String(deploys.docs.at(-1)!._id)
    opex = host('opex', { mounted: ['loja_antigo 2024-01-01T00:00:00Z'] })
    pauseOn(opex, '@@opex-mounted', () => linkEnvironmentVolumes(id, onB, 'local', runners(), shown(onB, REMOTE)))
    await runEnvironmentAction(id, { action: 'down' }, 'local', runners())
    expect(envs.docs[0]!.ownedVolumes).toEqual(expect.arrayContaining([{ server: 'opex', name: 'loja_antigo', createdAt: '2024-01-01T00:00:00Z' }, { server: REMOTE, name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }]))
    expect(envs.docs[0]!.ownedVolumes).toHaveLength(2)
  })

  it('F19: uma pendência com 101 volumes é confirmada pelo payload da tela (o id representa o conjunto inteiro)', async () => {
    const id = await deployedOnOpex()
    const many = Array.from({ length: 101 }, (_, index) => `loja_v${index}`)
    remote = host('produção', { owners: many.map((name) => `@@opex-volume ${name} 2025-01-01T00:00:00Z`) })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    const deployId = String(deploys.docs.at(-1)!._id)
    const payload = linkVolumesSchema.parse({ deployId, ...shown(deployId, REMOTE), confirm: true })
    await linkEnvironmentVolumes(id, payload.deployId, 'local', runners(), { serverId: payload.serverId, pendingId: payload.pendingId })
    expect(envs.docs[0]!.ownedVolumes).toHaveLength(101)
    // Um id de outra pendência não vale.
    await expect(linkEnvironmentVolumes(id, deployId, 'local', runners(), { serverId: REMOTE, pendingId: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ status: 409 })
  })

  it('F20: pendência gravada antes do id (sem `id`): o DTO dá um id estável e o payload do card passa pelo schema e pelo serviço', async () => {
    const id = await deployedOnOpex()
    remote = host('produção', { owners: ['@@opex-volume loja_db 2025-01-01T00:00:00Z'] })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    const stopped = deploys.docs.at(-1)!
    // Como ficou gravada pela versão anterior: sem o id.
    delete (stopped.unclaimedVolumes as { id?: string }).id
    const dto = deploySummary(stopped as unknown as IEnvironmentDeploy).unclaimedVolumes!
    expect(dto.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    // Estável: a mesma pendência dá o mesmo id.
    expect(deploySummary(stopped as unknown as IEnvironmentDeploy).unclaimedVolumes!.id).toBe(dto.id)
    const payload = linkVolumesSchema.parse({ deployId: String(stopped._id), serverId: dto.serverId, pendingId: dto.id, confirm: true })
    // Outro servidor ou outro conjunto de volumes: outro id, recusado.
    await expect(linkEnvironmentVolumes(id, payload.deployId, 'local', runners(), { serverId: payload.serverId, pendingId: pendingIdOf(payload.deployId, { serverId: OTHER, volumes: (stopped.unclaimedVolumes as { volumes: { name: string; createdAt: string }[] }).volumes }) })).rejects.toMatchObject({ status: 409 })
    await linkEnvironmentVolumes(id, payload.deployId, 'local', runners(), { serverId: payload.serverId, pendingId: payload.pendingId })
    expect(envs.docs[0]!.ownedVolumes).toEqual([{ server: REMOTE, name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }])
  })

  it('F18: a gravação dos volumes falha no meio do Derrubar: o vínculo anterior continua e nada é derrubado', async () => {
    const id = await deployedOnOpex()
    envs.docs[0]!.ownedVolumes = [{ server: 'opex', name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }]
    opex = host('opex', { mounted: ['loja_db 2025-01-01T00:00:00Z'] })
    const model = Environment as unknown as { updateOne: (...args: unknown[]) => Promise<unknown> }
    const original = model.updateOne.bind(model)
    // A gravação dos volumes falha; a reserva do ambiente (OPE-265, `actionLock`) segue normal.
    let failed = false
    const spy = vi.spyOn(model, 'updateOne').mockImplementation(async (...args: unknown[]) => {
      if (!failed && !JSON.stringify(args[1] ?? {}).includes('actionLock')) {
        failed = true
        throw new Error('o processo caiu')
      }
      return original(...args)
    })
    await expect(runEnvironmentAction(id, { action: 'down' }, 'local', runners())).rejects.toMatchObject({ status: 502 })
    expect(failed).toBe(true)
    spy.mockRestore()
    expect(envs.docs[0]!.ownedVolumes).toEqual([{ server: 'opex', name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }])
    expect(opex.commands().some((command) => command.includes(' down --remove-orphans'))).toBe(false)
  })

  it('F18: outra gravação entre a leitura e a escrita: a mescla é refeita sobre a lista nova, sem perder nada', async () => {
    const id = await deployedOnOpex()
    opex = host('opex', { mounted: ['loja_db 2025-01-01T00:00:00Z'] })
    const model = Environment as unknown as { updateOne: (...args: unknown[]) => Promise<unknown> }
    const original = model.updateOne.bind(model)
    const spy = vi.spyOn(model, 'updateOne').mockImplementationOnce(async (...args: unknown[]) => {
      // Vincular em outro servidor gravou no meio.
      envs.docs[0]!.ownedVolumes = [{ server: REMOTE, name: 'loja_db', createdAt: '2024-01-01T00:00:00Z' }]
      envs.docs[0]!.ownedVolumesRev = 7
      return original(...args)
    })
    await runEnvironmentAction(id, { action: 'down' }, 'local', runners())
    spy.mockRestore()
    expect(envs.docs[0]!.ownedVolumes).toEqual([
      { server: REMOTE, name: 'loja_db', createdAt: '2024-01-01T00:00:00Z' },
      { server: 'opex', name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' },
    ])
    expect(envs.docs[0]!.ownedVolumesRev).toBe(8)
  })

  it('F13: um volume alheio mais antigo que um deploy bem-sucedido do ambiente no servidor continua recusado', async () => {
    const id = await deployedOnOpex()
    await deploys.create({ environmentId: id, kind: 'deploy', status: 'success', serverId: null, startedAt: new Date('2026-01-01T00:00:00Z'), finishedAt: new Date('2026-01-01T00:10:00Z') })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    opex = host('opex', { owners: ['@@opex-volume loja_db 2020-01-01T00:00:00Z'] })
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: null, ...confirm('keep', null, REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs.at(-1)).toMatchObject({ status: 'failed' })
    expect(String(deploys.docs.at(-1)!.error)).toMatch(/sem dono \(loja_db\)/)
    expect(opex.commands().some((command) => command.includes('up -d'))).toBe(false)
  })

  it('F14: A → B, remover A e B → C: o histórico com o servidor removido não trava o mover', async () => {
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: OTHER, ...confirm('keep', OTHER, REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs.at(-1)!.status).toBe('success')
    // REMOTE (A) sai do cadastro, sem vínculo; o histórico ainda tem o deploy bem-sucedido nele.
    servers.docs.splice(servers.docs.findIndex((doc) => String(doc._id) === REMOTE), 1)
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: null, ...confirm('keep', null, OTHER) }, 'local', runners())
    await settle()
    expect(deploys.docs.at(-1)!.status).toBe('success')
  })

  it('F10: sem o registro (ou com o volume recriado), o mesmo nome continua recusado no retorno', async () => {
    opex = host('opex', { owners: ['@@opex-volume loja_db 2025-01-01T00:00:00Z'] })
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    envs.docs[0]!.ownedVolumes = [{ server: 'opex', name: 'loja_db', createdAt: '2024-06-01T00:00:00Z' }]
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: null, ...confirm('keep', null, REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs.at(-1)).toMatchObject({ status: 'failed' })
    expect(String(deploys.docs.at(-1)!.error)).toMatch(/sem dono \(loja_db\)/)
  })

  it('F10: o Docker da origem não lista os volumes: o mover para antes de mexer em qualquer servidor', async () => {
    opex = host('opex', { fail: '@@opex-mounted' })
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs[0]).toMatchObject({ status: 'failed' })
    expect(String(deploys.docs[0]!.error)).toMatch(/registrar os volumes do ambiente em Servidor do Opex/)
    expect(remote.commands().some((command) => command.includes('up -d'))).toBe(false)
  })

  it('F4: o pr\u00f3prio projeto (mesma pasta) n\u00e3o \u00e9 colis\u00e3o', async () => {
    remote = host('produ\u00e7\u00e3o', { owners: ['$HOME/opex-envs/loja'] })
    const id = await deployedOnOpex()
    await runEnvironmentAction(id, { action: 'move', buildOn: 'server', runOn: 'server', serverId: REMOTE, ...confirm('keep', REMOTE) }, 'local', runners())
    await settle()
    expect(deploys.docs[0]!.status).toBe('success')
    const overrideWrite = remote.commands().filter((command) => command.includes('docker-compose.opex.yml') && command.includes('base64 -d')).at(-1)!
    const override = Buffer.from(/printf %s '([^']+)'/.exec(overrideWrite)![1]!, 'base64').toString('utf8')
    expect(override).toContain(`volumes:\n  "db":\n    labels:\n      dev.opex.environment.id: "${id}"`)
  })
})
