import { describe, expect, it } from 'vitest'
import { filterEnvironmentList, normalizeMachineFilter, DEFAULT_ENVIRONMENT_FILTERS } from '@/features/environments/filters'
import { placementProblem, REMOTE_PLACEMENT_PROBLEM } from '@/features/environments/schemas'
import type { EnvironmentDto, UnmanagedProjectDto } from '@/features/environments/types'
import { groupByPlacement, machineOptions, moveWarning, originCleanupText, pendingDeployItems, placementLabel, serverNameOf } from '@/features/environments/view'

/** OPE-242: regras puras de onde o ambiente roda — servidor remoto, grupos, rótulos, avisos e o filtro Máquina. */

const OPEX = 'o'.repeat(24).replace(/o/g, '0')
const PROD = 'a'.repeat(24)
const SERVERS = [
  { id: OPEX, name: 'Servidor do Opex', isDefault: true },
  { id: PROD, name: 'Produção', isDefault: false },
]

const env = (overrides: Partial<EnvironmentDto>): EnvironmentDto =>
  ({
    id: overrides.id ?? 'e1',
    name: overrides.name ?? 'Loja',
    slug: 'loja',
    source: { kind: 'central', centralId: 'c', ref: 'main', composeFile: 'docker-compose.yml', services: [], projectName: 'loja' },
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
    deployedOn: null,
    deployedVersion: null,
    deployedComposeVersion: null,
    lastDeploy: null,
    services: [],
    createdAt: '',
    updatedAt: '',
    serverId: null,
    serverName: 'Servidor do Opex',
    serverChangePending: false,
    codeDelivery: 'transfer',
    ...overrides,
  }) as EnvironmentDto

describe('placementProblem', () => {
  it('servidor remoto: build e execução no servidor; o Servidor do Opex aceita o PC', () => {
    const source = { kind: 'central' as const }
    expect(placementProblem(source, 'pc', 'server', { remote: true })).toBe(REMOTE_PLACEMENT_PROBLEM)
    expect(placementProblem(source, 'server', 'pc', { remote: true })).toBe(REMOTE_PLACEMENT_PROBLEM)
    expect(placementProblem(source, 'server', 'server', { remote: true })).toBeNull()
    expect(placementProblem(source, 'pc', 'pc')).toBeNull()
  })

  it('o PC fica desligado com o motivo num servidor remoto', () => {
    const pc = machineOptions(true, null, { remote: true }).find((option) => option.value === 'pc')!
    expect(pc.disabled).toBe(true)
    expect(pc.title).toMatch(/OPE-243/)
  })
})

describe('grupos e rótulos', () => {
  it('um grupo por servidor (o do Opex primeiro), pelo servidor implantado, e o PC por último', () => {
    const items = [
      env({ id: 'pc', runOn: 'pc', deployedOn: { buildOn: 'pc', runOn: 'pc', serverId: null } }),
      env({ id: 'prod', serverId: PROD, deployedOn: { buildOn: 'server', runOn: 'server', serverId: PROD } }),
      env({ id: 'opex' }),
      // Trocado no Editar e ainda não implantado: continua no grupo de onde está.
      env({ id: 'pendente', serverId: PROD, serverChangePending: true, deployedOn: { buildOn: 'server', runOn: 'server', serverId: OPEX } }),
    ]
    const groups = groupByPlacement(items, SERVERS)
    expect(groups.map((group) => [group.name, group.items.map((item) => item.id)])).toEqual([
      ['Servidor do Opex', ['opex', 'pendente']],
      ['Produção', ['prod']],
      ['PC', ['pc']],
    ])
    expect(groups[0]!.isDefault).toBe(true)
  })

  it('rótulo com o nome do servidor, aviso do mover entre servidores e o texto da escolha da origem', () => {
    expect(placementLabel('server', 'server', 'Produção')).toBe('Build e execução em Produção')
    expect(placementLabel('pc', 'server')).toBe('Build no pc → execução no servidor')
    const deployed = env({ deployedOn: { buildOn: 'server', runOn: 'server', serverId: null } })
    expect(moveWarning(deployed, 'server')).toBeNull()
    expect(moveWarning(deployed, 'server', { change: true, from: 'Servidor do Opex', to: 'Produção' })).toContain('os dados em Servidor do Opex não vão para Produção')
    expect(originCleanupText('delete', 'Produção')).toContain('apagados depois de o deploy no destino concluir')
    expect(originCleanupText('keep', 'Produção')).toContain('nada é apagado')
    expect(serverNameOf(SERVERS, null)).toBe('Servidor do Opex')
    expect(serverNameOf(SERVERS, PROD)).toBe('Produção')
  })

  it('troca de servidor pendente vira aviso do card', () => {
    const items = pendingDeployItems(env({ serverChangePending: true, serverName: 'Produção', deployedOn: { buildOn: 'server', runOn: 'server', serverId: null } }))
    expect(items[0]).toMatchObject({ key: 'server' })
  })
})

describe('filtro Máquina', () => {
  const unmanaged = (machine: 'server' | 'pc', serverId: string | null): UnmanagedProjectDto => ({ machine, serverId, projectName: `p-${serverId}-${machine}`, workingDir: null, configFiles: [], git: false, containers: 1, running: 1, services: [], ports: [] })

  it('valores = ids dos servidores e pc; o legado `server` vale como o Servidor do Opex', () => {
    expect(normalizeMachineFilter(['server', 'pc'], OPEX)).toEqual([OPEX, 'pc'])
    const list = {
      items: [env({ id: 'opex' }), env({ id: 'prod', serverId: PROD }), env({ id: 'pc', runOn: 'pc' })],
      unmanaged: [unmanaged('server', OPEX), unmanaged('server', PROD), unmanaged('pc', OPEX)],
    }
    const byProd = filterEnvironmentList(list, { ...DEFAULT_ENVIRONMENT_FILTERS, machines: [PROD] }, OPEX)
    expect(byProd.items.map((item) => item.id)).toEqual(['prod'])
    expect(byProd.unmanaged.map((item) => item.serverId)).toEqual([PROD])
    const legacy = filterEnvironmentList(list, { ...DEFAULT_ENVIRONMENT_FILTERS, machines: ['server'] }, OPEX)
    expect(legacy.items.map((item) => item.id)).toEqual(['opex'])
    const pc = filterEnvironmentList(list, { ...DEFAULT_ENVIRONMENT_FILTERS, machines: ['pc'] }, OPEX)
    expect(pc.items.map((item) => item.id)).toEqual(['pc'])
  })
})
