import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EnvironmentsBuilder } from '@/features/environments/schemas'

/** Builder do servidor: salvar (recriar, pendente ou nada), ações com confirmação, pendência, auditoria e tempo real. */

const mocks = vi.hoisted(() => ({
  /** Documento do Servidor do Opex (o builder fica nele desde a OPE-242). */
  doc: null as Record<string, unknown> | null,
  /** Servidores remotos (OPE-242), por id. */
  remote: {} as Record<string, Record<string, unknown>>,
  queues: [] as (string | undefined)[],
  building: false,
  preview: false,
  exclusive: vi.fn(async <T,>(run: () => Promise<T>) => run()),
  audit: vi.fn(async () => undefined),
  publish: vi.fn(async () => undefined),
  /** Reserva vencida da fila de cada remoto (OPE-242, F11), por fila. */
  stale: {} as Record<string, { jobId: string; jobAccount: string | null; expiredAt: string }>,
  /** O erro real da fila presa (OPE-242, F11), como o `build-lease` lança. */
  Blocked: class BuildQueueBlockedError extends Error {
    readonly code = 'BUILD_QUEUE_BLOCKED'
    constructor(
      readonly jobId: string,
      readonly jobAccount: string | null,
    ) {
      super(`A fila do build deste servidor está presa a um build anterior (job ${jobId}, iniciado pela conta SSH ${jobAccount}). Confira no servidor e use "Liberar a fila" no Builder do servidor.`)
    }
  },
}))

vi.mock('@/lib/db', () => ({ recordAudit: mocks.audit, AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', CRIAR: 'CRIAR' } }))
vi.mock('@/lib/instance', () => ({ isPreviewInstance: () => mocks.preview }))
vi.mock('@/features/agentic/server/build-queue', () => ({
  isBuildActive: async (queue?: string) => (queue ? Boolean(mocks.remote[queue.replace('server:', '')]?.building) : mocks.building),
  runExclusiveBuild: async <T,>(run: () => Promise<T>, options?: { queue?: string }) => {
    mocks.queues.push(options?.queue)
    return mocks.exclusive(run)
  },
}))
vi.mock('@/features/agentic/server/build-lease', () => ({
  BuildQueueBlockedError: mocks.Blocked,
  staleBuildLease: async (key: string) => mocks.stale[key] ?? null,
  releaseStaleBuildLease: async (key: string, jobId: string) => {
    if (mocks.stale[key]?.jobId !== jobId) return false
    delete mocks.stale[key]
    return true
  },
}))
vi.mock('@/features/environments/server/models', () => {
  type Query = { _id?: string; kind?: string; builderPending?: unknown; builderPendingClaim?: unknown }
  const read = (query: Query) => (query._id ? (mocks.remote[query._id] ?? null) : mocks.doc)
  const write = (query: Query, next: Record<string, unknown>) => {
    if (query._id) mocks.remote[query._id] = next
    else mocks.doc = next
  }
  return {
    environmentsDb: async () => {},
    EnvironmentServer: {
      findOne: (query: Query) => ({ select: () => ({ lean: async () => read(query) }) }),
      find: (query: { builderPending?: unknown }) => ({
        select: () => ({ lean: async () => Object.entries(mocks.remote).filter(([, doc]) => !('builderPending' in query) || (doc.builderPending ?? null) !== null).map(([id]) => ({ _id: id })) }),
      }),
      updateOne: async (query: Query, update: { $set: Record<string, unknown> }) => {
        // Gravações condicionadas: `builderPending: null` e a reivindicação da tentativa (`builderPendingClaim`).
        const doc = read(query)
        if ('builderPending' in query && query.builderPending === null && (doc?.builderPending ?? null) !== null) return { modifiedCount: 0 }
        if ('builderPendingClaim' in query && (doc?.builderPendingClaim ?? null) !== query.builderPendingClaim) return { modifiedCount: 0 }
        write(query, { ...(doc ?? {}), ...update.$set })
        return { modifiedCount: 1 }
      },
      // Atômico como no Mongo: confere e grava no mesmo passo (sem `await` no meio).
      findOneAndUpdate: (query: Query, update: { $set: Record<string, unknown> }) => {
        const before = read(query)
        const matches = Boolean(before) && (!('builderPending' in query) || (before!.builderPending !== null && before!.builderPending !== undefined))
        if (matches) write(query, { ...before, ...update.$set })
        return { lean: async () => (matches ? before : null) }
      },
    },
  }
})
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@/features/environments/server/access', async (original) => ({
  ...((await original()) as object),
  resolveEnvServer: async (id: string | null) => ({ id, key: id ?? 'opex', name: 'Produção' }),
  // O executor informado atende o servidor (sem SSH de verdade, inclusive pela rota).
  toRunners: (run: unknown) => ({ forServer: () => run }),
  pinServerRunner: async (server: { run: unknown }) => ({ run: server.run, destination: null }),
}))
vi.mock('@/features/environments/server/settings', () => ({ envLog: { info: vi.fn(), warn: vi.fn() }, publishEnvironment: mocks.publish, runEnvHost: vi.fn() }))

import { getBuilderStatus, releaseBuildQueue, runBuilderAction, runPendingBuilderRecreate, saveBuilderConfig } from '@/features/environments/server/builder'

const config = (overrides: Partial<EnvironmentsBuilder> = {}): EnvironmentsBuilder => ({ name: 'limited-builder', memoryGb: 24, cpus: 6, swapGb: 16, useAsDefault: true, allowNetworkHost: true, ...overrides })

/** Docker do host simulado: o estado do builder e os comandos que rodaram. */
function host(options: { exists?: boolean; driver?: string; state?: string; fail?: RegExp; dockerDown?: boolean; noContainer?: boolean } = {}) {
  const exists = options.exists ?? true
  const commands: string[] = []
  const status = [
    '@@opex-builder name limited-builder',
    '@@opex-builder inspect',
    ...(exists ? [`Driver:        ${options.driver ?? 'docker-container'}`, 'Status:                running', 'BuildKit daemon flags: --allow-insecure-entitlement=network.host'] : ['ERROR: no builder found']),
    `@@opex-builder inspect-exit ${exists ? 0 : 1}`,
    '@@opex-builder current',
    'limited-builder',
    '@@opex-builder container',
    ...(exists && !options.noContainer ? [`${options.state ?? 'running'}|25769803776|42949672960|6000000000|0|0`] : []),
    '@@opex-builder stats',
    ...(exists && !options.noContainer ? ['1.50%|2GiB / 24GiB|8.33%'] : []),
    '@@opex-builder host',
    ...(options.dockerDown ? [] : ['8|33648398336']),
    `@@opex-builder docker-exit ${options.dockerDown ? 1 : 0}`,
  ].join('\n')
  const run = vi.fn(async (command: string) => {
    if (command.includes('@@opex-builder')) return { exitCode: 0, output: status }
    commands.push(command)
    if (options.fail?.test(command)) return { exitCode: 1, output: 'ERROR: failed to create\n' }
    return { exitCode: 0, output: '' }
  })
  return { run, commands }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.doc = null
  mocks.remote = {}
  mocks.queues = []
  mocks.building = false
  mocks.preview = false
  mocks.stale = {}
})

describe('estado', () => {
  it('sem configuração: mostra o builder atual como não gerenciado, com a sugestão lida do host', async () => {
    const dto = await getBuilderStatus(host().run)
    expect(dto).toMatchObject({ managed: false, name: 'limited-builder', status: 'running', isHostDefault: true, applied: { memoryGb: 24, swapGb: 16, cpus: 6 }, container: 'buildx_buildkit_limited-builder0' })
    expect(dto.suggested).toEqual(config())
    expect(dto.usage).toMatchObject({ cpuPercent: 1.5 })
  })

  it('Docker do servidor fora do ar: "Sem resposta" com o erro (nunca "Não existe"), e salvar recusa sem gravar', async () => {
    const { run, commands } = host({ exists: false, dockerDown: true })
    const dto = await getBuilderStatus(run)
    expect(dto.status).toBe('unknown')
    expect(dto.error).toContain('O Docker do servidor não respondeu')
    await expect(saveBuilderConfig(config(), 'local', run)).rejects.toMatchObject({ status: 502, code: 'BUILDER_DOCKER_FAILED' })
    expect(mocks.doc).toBeNull()
    expect(commands).toEqual([])
  })

  it('builder do driver docker: sem container, a sugestão é um builder novo do Opex', async () => {
    const dto = await getBuilderStatus(host({ driver: 'docker' }).run)
    expect(dto.status).toBe('unmanageable')
    expect(dto.suggested.name).toBe('opex-builder')
  })
})

describe('salvar a configuração', () => {
  it('mesmos limites (assumir o builder de hoje): só salva, nada é recriado', async () => {
    const { run, commands } = host()
    const result = await saveBuilderConfig(config(), 'local', run)
    expect(commands).toEqual([])
    expect(mocks.doc?.builder).toEqual(config())
    expect(result.message).toContain('já estavam aplicados')
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ entidade: 'Ambiente', entidadeId: 'builder', acao: 'CRIAR' }))
    expect(mocks.publish).toHaveBeenCalledWith(null, 'builder')
  })

  it('limites novos sem build: recria com --keep-state na vez da fila global do build', async () => {
    const { run, commands } = host()
    const result = await saveBuilderConfig(config({ memoryGb: 16, swapGb: 8 }), 'local', run)
    expect(mocks.exclusive).toHaveBeenCalledTimes(1)
    expect(commands[0]).toContain('docker buildx rm --keep-state limited-builder')
    expect(commands[0]).toContain('--driver-opt memory=16384m')
    expect(result.message).toContain('recriado com os novos limites')
    expect(mocks.doc?.builderPending).toBeNull()
  })

  it('limites novos com build em andamento: docker update agora e a recriação fica pendente', async () => {
    mocks.building = true
    const { run, commands } = host()
    const result = await saveBuilderConfig(config({ memoryGb: 16, swapGb: 8 }), 'local', run)
    expect(commands).toEqual(['docker update --memory 16384m --memory-swap 24576m --cpus 6 buildx_buildkit_limited-builder0 >/dev/null'])
    expect(mocks.exclusive).not.toHaveBeenCalled()
    expect(mocks.doc?.builderPending).toMatchObject({ reason: expect.any(String) })
    expect(result.message).toContain('roda quando o build terminar')
  })

  it('instância no buildx sem o container: salvar recria com os limites novos e a linha avisa', async () => {
    mocks.doc = { builder: config() }
    const { run, commands } = host({ noContainer: true })
    expect((await getBuilderStatus(run)).containerMissing).toBe(true)
    const result = await saveBuilderConfig(config({ memoryGb: 16, swapGb: 8 }), 'local', run)
    expect(commands[0]).toContain('docker buildx rm --keep-state limited-builder')
    expect(commands[0]).toContain('--driver-opt memory=16384m')
    expect(result.message).not.toContain('já estavam aplicados')
  })

  it('instância sem container com build em andamento: sem docker update (não há container), recriação pendente', async () => {
    mocks.building = true
    const { run, commands } = host({ noContainer: true })
    const result = await saveBuilderConfig(config({ memoryGb: 16, swapGb: 8 }), 'local', run)
    expect(commands).toEqual([])
    expect(mocks.doc?.builderPending).toBeTruthy()
    expect(result.message).toContain('roda quando o build terminar')
  })

  it('builder inexistente: só salva e a linha oferece Criar', async () => {
    const { run, commands } = host({ exists: false })
    const result = await saveBuilderConfig(config(), 'local', run)
    expect(commands).toEqual([])
    expect(result.message).toContain('use Criar')
  })

  it('mais CPUs que o servidor: recusa sem gravar', async () => {
    await expect(saveBuilderConfig(config({ cpus: 12 }), 'local', host().run)).rejects.toMatchObject({ status: 422 })
    expect(mocks.doc).toBeNull()
  })

  it('falha ao recriar: erro 502 com a última linha e a falha fica na linha', async () => {
    const { run } = host({ fail: /buildx rm --keep-state/ })
    await expect(saveBuilderConfig(config({ memoryGb: 16, swapGb: 8 }), 'local', run)).rejects.toMatchObject({ status: 502, code: 'BUILDER_FAILED' })
    expect(mocks.doc?.builderLastAction).toMatchObject({ ok: false, message: expect.stringContaining('ERROR: failed to create') })
    expect(mocks.publish).toHaveBeenCalledWith(null, 'builder')
  })
})

describe('ações', () => {
  beforeEach(() => {
    mocks.doc = { builder: config() }
  })

  it('sem configuração: pede para gerenciar antes', async () => {
    mocks.doc = null
    await expect(runBuilderAction({ action: 'start' }, 'local', host().run)).rejects.toMatchObject({ status: 409, code: 'BUILDER_NOT_CONFIGURED' })
  })

  it('criar o builder que sumiu: cria com os limites salvos, audita e publica', async () => {
    const { run, commands } = host({ exists: false })
    const result = await runBuilderAction({ action: 'create' }, 'local', run)
    expect(commands[0]).toContain('docker buildx create --name limited-builder')
    expect(result.message).toBe('Builder limited-builder criado com os limites salvos.')
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ acao: 'CRIAR', depois: expect.objectContaining({ acao: 'create' }) }))
    expect(mocks.publish).toHaveBeenCalledWith(null, 'builder')
  })

  it('apagar exige confirmação; com build em andamento exige force', async () => {
    const { run, commands } = host()
    await expect(runBuilderAction({ action: 'delete' }, 'local', run)).rejects.toMatchObject({ status: 409, code: 'BUILDER_CONFIRM_REQUIRED' })
    mocks.building = true
    await expect(runBuilderAction({ action: 'delete', confirm: true }, 'local', run)).rejects.toMatchObject({ status: 409, code: 'BUILDER_BUILD_RUNNING' })
    await expect(runBuilderAction({ action: 'stop' }, 'local', run)).rejects.toMatchObject({ status: 409, code: 'BUILDER_BUILD_RUNNING' })
    expect(commands).toEqual([])
    await runBuilderAction({ action: 'delete', confirm: true, force: true }, 'local', run)
    expect(commands).toEqual(['docker buildx rm limited-builder'])
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ acao: 'EXCLUIR', depois: expect.objectContaining({ forcado: true }) }))
  })

  it('recriar com build em andamento fica pendente; sem build recria na vez da fila', async () => {
    mocks.building = true
    const { run, commands } = host()
    expect((await runBuilderAction({ action: 'recreate' }, 'local', run)).message).toContain('roda quando ele terminar')
    expect(commands).toEqual([])
    expect(mocks.doc?.builderPending).toBeTruthy()
    mocks.building = false
    await runBuilderAction({ action: 'recreate' }, 'local', run)
    expect(mocks.exclusive).toHaveBeenCalledTimes(1)
    expect(commands[0]).toContain('--keep-state')
    expect(mocks.doc?.builderPending).toBeNull()
  })

  it('levantar um builder que não existe: pede Criar', async () => {
    await expect(runBuilderAction({ action: 'start' }, 'local', host({ exists: false }).run)).rejects.toMatchObject({ status: 409, code: 'BUILDER_MISSING' })
  })
})

describe('recriação pendente', () => {
  it('roda só sem build, tira a pendência e audita como sistema', async () => {
    mocks.doc = { builder: config(), builderPending: { requestedAt: new Date(), reason: 'x' } }
    const { run, commands } = host()
    mocks.building = true
    expect(await runPendingBuilderRecreate(run)).toBe(false)
    expect(commands).toEqual([])
    mocks.building = false
    expect(await runPendingBuilderRecreate(run)).toBe(true)
    expect(commands[0]).toContain('docker buildx rm --keep-state limited-builder')
    expect(mocks.doc?.builderPending).toBeNull()
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ userId: 'system' }))
  })

  it('dois chamadores ao mesmo tempo (tick e motor da fila): uma única recriação', async () => {
    mocks.doc = { builder: config(), builderPending: { requestedAt: new Date(), reason: 'x' } }
    const { run, commands } = host()
    const results = await Promise.all([runPendingBuilderRecreate(run), runPendingBuilderRecreate(run)])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(commands.filter((command) => command.includes('--keep-state'))).toHaveLength(1)
    expect(mocks.audit).toHaveBeenCalledTimes(1)
  })

  it('recriação pendente que falha: a pendência não volta e a falha fica na linha', async () => {
    mocks.doc = { builder: config(), builderPending: { requestedAt: new Date(), reason: 'x' } }
    const { run } = host({ fail: /--keep-state/ })
    expect(await runPendingBuilderRecreate(run)).toBe(false)
    expect(mocks.doc?.builderPending).toBeNull()
    expect(mocks.doc?.builderLastAction).toMatchObject({ ok: false })
    expect(await runPendingBuilderRecreate(run)).toBe(false)
  })

  it('sem pendência ou na prévia de uma mesa: não faz nada', async () => {
    mocks.doc = { builder: config() }
    const { run, commands } = host()
    expect(await runPendingBuilderRecreate(run)).toBe(false)
    mocks.doc = { builder: config(), builderPending: { requestedAt: new Date(), reason: 'x' } }
    mocks.preview = true
    expect(await runPendingBuilderRecreate(run)).toBe(false)
    expect(commands).toEqual([])
  })
})

describe('OPE-242: builder por servidor', () => {
  const REMOTE = 'a'.repeat(24)

  it('estado e configuração ficam no documento do servidor; a recriação vai na fila dele (não na global)', async () => {
    mocks.remote[REMOTE] = { builder: config({ memoryGb: 8 }) }
    const { run, commands } = host()
    const result = await saveBuilderConfig(config({ memoryGb: 12 }), 'local', run, REMOTE)
    expect(mocks.remote[REMOTE]!.builder).toMatchObject({ memoryGb: 12 })
    expect(mocks.doc).toBeNull()
    expect(commands.some((command) => command.includes('--keep-state'))).toBe(true)
    expect(mocks.queues).toEqual([`server:${REMOTE}`])
    expect(mocks.publish).toHaveBeenCalledWith(null, 'builder', { serverId: REMOTE })
    expect(result.builder.managed).toBe(true)
  })

  it('F11: a reserva vencida da fila aparece no estado; "Liberar a fila" é explícito, auditado e só vale para aquele job', async () => {
    mocks.remote[REMOTE] = { builder: config() }
    mocks.stale[`server:${REMOTE}`] = { jobId: 'envdeploy-d1-3', jobAccount: 'deploy-a', expiredAt: '2026-12-03T10:00:00.000Z' }
    const { run } = host()
    expect((await getBuilderStatus(run, REMOTE)).staleQueue).toEqual({ jobId: 'envdeploy-d1-3', account: 'deploy-a', expiredAt: '2026-12-03T10:00:00.000Z' })
    // O Servidor do Opex usa a fila das mesas: nunca mostra reserva.
    mocks.doc = { builder: config() }
    expect((await getBuilderStatus(run)).staleQueue).toBeNull()
    await expect(releaseBuildQueue(REMOTE, 'outro-job', 'local', run)).rejects.toMatchObject({ status: 409, code: 'BUILD_QUEUE_NOT_STALE' })
    expect(mocks.audit).not.toHaveBeenCalled()
    const result = await releaseBuildQueue(REMOTE, 'envdeploy-d1-3', 'local', run)
    expect(result.message).toContain('Fila do build liberada')
    expect(result.builder.staleQueue).toBeNull()
    expect(mocks.audit).toHaveBeenCalledTimes(1)
    expect(mocks.publish).toHaveBeenCalledWith(null, 'builder', { serverId: REMOTE })
  })

  it('F11: Recriar com a fila presa responde 409 BUILD_QUEUE_BLOCKED com o que fazer (não o 500 genérico)', async () => {
    mocks.remote[REMOTE] = { builder: config() }
    mocks.exclusive.mockRejectedValueOnce(new mocks.Blocked('envdeploy-d1-3', 'deploy-a'))
    const { run } = host()
    await expect(runBuilderAction({ action: 'recreate' }, 'local', run, REMOTE)).rejects.toMatchObject({ status: 409, code: 'BUILD_QUEUE_BLOCKED', message: expect.stringContaining('Liberar a fila'), details: { jobId: 'envdeploy-d1-3', account: 'deploy-a' } })
  })

  it('F11: a rota de Recriar devolve 409 com a instrução', async () => {
    mocks.remote[REMOTE] = { builder: config() }
    mocks.exclusive.mockRejectedValueOnce(new mocks.Blocked('envdeploy-d1-3', 'deploy-a'))
    const { runEnvHost } = await import('@/features/environments/server/settings')
    vi.mocked(runEnvHost).mockImplementation(host().run)
    const { POST } = await import('@/app/api/environments/servers/[id]/builder/actions/route')
    const { NextRequest } = await import('next/server')
    const res = await POST(new NextRequest(`http://localhost/api/environments/servers/${REMOTE}/builder/actions`, { method: 'POST', body: JSON.stringify({ action: 'recreate' }) }), { params: Promise.resolve({ id: REMOTE }) })
    expect(res.status).toBe(409)
    const body = JSON.stringify(await res.json())
    expect(body).toContain('BUILD_QUEUE_BLOCKED')
    expect(body).toContain('Liberar a fila')
  })

  it('F12: a pendência volta quando a fila está presa; depois de liberar, o próximo tick recria', async () => {
    const requestedAt = new Date('2026-12-03T09:00:00Z')
    mocks.remote[REMOTE] = { builder: config(), builderPending: { requestedAt, reason: 'Limites alterados durante um build' } }
    const { run, commands } = host()
    mocks.exclusive.mockRejectedValueOnce(new mocks.Blocked('envdeploy-d1-3', 'deploy-a'))
    expect(await runPendingBuilderRecreate(run)).toBe(false)
    expect(mocks.remote[REMOTE]!.builderPending).toEqual({ requestedAt, reason: 'Limites alterados durante um build' })
    expect(mocks.remote[REMOTE]!.builderLastAction).toMatchObject({ action: 'pending', ok: false, message: expect.stringContaining('Liberar a fila') })
    // O dono liberou a fila: o próximo tick roda a recriação prometida.
    expect(await runPendingBuilderRecreate(run)).toBe(true)
    expect(mocks.remote[REMOTE]!.builderPending).toBeNull()
    expect(commands.filter((command) => command.includes('--keep-state'))).toHaveLength(1)
  })

  it('F15: reivindicar, Apagar no meio, fila presa e liberar: a pendência cancelada não volta nem recria o builder', async () => {
    mocks.remote[REMOTE] = { builder: config(), builderPending: { requestedAt: new Date('2026-12-03T09:00:00Z'), reason: 'antigo' } }
    const { run, commands } = host()
    mocks.exclusive.mockImplementationOnce(async () => {
      // Enquanto o tick esperava a fila, o dono apagou o builder (a pendência é cancelada).
      await runBuilderAction({ action: 'delete', confirm: true }, 'local', run, REMOTE)
      throw new mocks.Blocked('envdeploy-d1-3', 'deploy-a')
    })
    expect(await runPendingBuilderRecreate(run)).toBe(false)
    expect(mocks.remote[REMOTE]!.builderPending).toBeNull()
    // A fila foi liberada: o próximo tick não tem nada a recriar.
    expect(await runPendingBuilderRecreate(run)).toBe(false)
    expect(commands.filter((command) => command.includes('--keep-state'))).toHaveLength(0)
  })

  it('F12: um pedido mais novo feito durante a tentativa não é sobrescrito pela pendência antiga', async () => {
    mocks.remote[REMOTE] = { builder: config(), builderPending: { requestedAt: new Date('2026-12-03T09:00:00Z'), reason: 'antigo' } }
    const newer = { requestedAt: new Date('2026-12-03T09:05:00Z'), reason: 'novo' }
    mocks.exclusive.mockImplementationOnce(async () => {
      mocks.remote[REMOTE]!.builderPending = newer
      mocks.remote[REMOTE]!.builderPendingClaim = null
      throw new mocks.Blocked('envdeploy-d1-3', 'deploy-a')
    })
    expect(await runPendingBuilderRecreate(host().run)).toBe(false)
    expect(mocks.remote[REMOTE]!.builderPending).toEqual(newer)
  })

  it('o builder do Servidor do Opex continua na fila global e no documento do Opex', async () => {
    mocks.doc = { builder: config({ memoryGb: 8 }) }
    const { run } = host()
    await saveBuilderConfig(config({ memoryGb: 12 }), 'local', run)
    expect(mocks.doc?.builder).toMatchObject({ memoryGb: 12 })
    expect(mocks.queues).toEqual([undefined])
  })

  it('pendência por servidor: o build de outro servidor não segura a recriação; cada um consome a sua', async () => {
    mocks.doc = { builder: config(), builderPending: { requestedAt: new Date(), reason: 'x' } }
    mocks.building = true
    mocks.remote[REMOTE] = { builder: config(), builderPending: { requestedAt: new Date(), reason: 'y' } }
    const { run, commands } = host()
    expect(await runPendingBuilderRecreate(run)).toBe(true)
    // O Opex tem build em andamento: a pendência dele fica; a do remoto roda.
    expect(mocks.doc?.builderPending).not.toBeNull()
    expect(mocks.remote[REMOTE]!.builderPending).toBeNull()
    expect(commands.filter((command) => command.includes('--keep-state'))).toHaveLength(1)
    expect(mocks.queues).toEqual([`server:${REMOTE}`])
  })
})
