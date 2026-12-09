import { describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'

/** OPE-265: fonte do modal do deploy, do histórico e dos logs no portal — rotas de /api/cliente e chaves sob o prefixo. */

vi.mock('@/features/orcamentos/portal/ClientePortalContext', () => ({ useClientePortal: () => ({ clientId: 'c1' }) }))
vi.mock('@/lib/pusher/client', () => ({ acquireChannel: vi.fn(), releaseChannel: vi.fn(), isPusherClientAvailable: () => false }))

import { portalDeploysApi, portalEnvironmentsKey, portalEnvironmentsListKey } from '@/features/environments/portal/hooks'

const ok = (data: unknown) => ({ data: { success: true, data } })

describe('portalDeploysApi', () => {
  it('usa as rotas do portal (com o vínculo no servidor)', async () => {
    const api = { get: vi.fn(async (url: string) => ok(url.includes('/deploys/') ? { environmentName: 'Loja' } : [])), post: vi.fn(async () => ok({ output: 'linhas' })) }
    const source = portalDeploysApi(api as never, 'c1')
    await source.getDeploy('d/1')
    expect(api.get).toHaveBeenCalledWith('/cliente/ambientes/deploys/d%2F1')
    await source.listDeploys('e1')
    expect(api.get).toHaveBeenLastCalledWith('/cliente/ambientes/e1/deploys')
    expect(await source.readLogs('e1')).toBe('linhas')
    expect(api.post).toHaveBeenCalledWith('/cliente/ambientes/e1/logs')
    expect(source.eventsPath('d1')).toBe('/api/cliente/ambientes/deploys/d1/events?clientId=c1')
  })

  it('regressão F4: o retrato e o NDJSON do log levam o cliente na URL (o `fetch` não tem o x-client-id): a pré-visualização do dono acha o cliente', async () => {
    const { snapshotUrl } = await import('@/features/agentic/stream-query')
    const { requestedClientId } = await import('@/features/auth/server/context')
    const { NextRequest } = await import('next/server')
    const path = portalDeploysApi({} as never, 'c1').eventsPath('d1')
    for (const url of [path, snapshotUrl(path)]) expect(requestedClientId(new NextRequest(`http://opex${url}`, { method: 'POST' }))).toBe('c1')
    expect(snapshotUrl(path)).toBe('/api/cliente/ambientes/deploys/d1/events?clientId=c1&snapshot=1')
  })

  it('o evento do canal do cliente (invalidar pelo prefixo) relê a lista, o histórico e o deploy aberto', async () => {
    const source = portalDeploysApi({} as never, 'c1')
    const client = new QueryClient()
    const keys = [portalEnvironmentsListKey('c1'), source.deploysKey('e1'), source.deployKey('d1')]
    for (const key of keys) client.setQueryData(key, [])
    // Outro cliente fica de fora.
    client.setQueryData(portalDeploysApi({} as never, 'c2').deployKey('d1'), [])
    await client.invalidateQueries({ queryKey: portalEnvironmentsKey('c1') })
    for (const key of keys) expect(client.getQueryState(key)!.isInvalidated).toBe(true)
    expect(client.getQueryState(portalDeploysApi({} as never, 'c2').deployKey('d1'))!.isInvalidated).toBe(false)
  })
})
