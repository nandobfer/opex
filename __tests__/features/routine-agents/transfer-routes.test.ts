import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Rotas do Exportar / Importar dos agentes rotineiros (OPE-257): sessão do dono, corpo validado com o mesmo schema da tela. */

const mocks = vi.hoisted(() => ({ admin: vi.fn(async () => ({ kind: 'admin' })), exportRoutineAgents: vi.fn(), previewRoutineImport: vi.fn(), importRoutineAgents: vi.fn() }))
vi.mock('@/features/auth/server/context', () => ({ requireAdminSession: mocks.admin }))
vi.mock('@/features/routine-agents/server/transfer', () => ({ exportRoutineAgents: mocks.exportRoutineAgents, previewRoutineImport: mocks.previewRoutineImport, importRoutineAgents: mocks.importRoutineAgents }))

import { POST as EXPORT } from '@/app/api/routine-agents/export/route'
import { POST as PREVIEW } from '@/app/api/routine-agents/import/preview/route'
import { POST as IMPORT } from '@/app/api/routine-agents/import/route'
import { DomainError } from '@/lib/api/route'

const BASE = 'http://localhost/api/routine-agents'
const post = (path: string, body: unknown) => new NextRequest(`${BASE}${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
const ctx = { params: Promise.resolve({}) }
const ID = '0123456789abcdef01234567'
const agent = { name: 'Leitor', objective: 'Ler', engine: 'opencode', opencode: { model: 'openai/gpt-5' } }

beforeEach(() => vi.clearAllMocks())

describe('rotas do Exportar / Importar dos rotineiros', () => {
  it('Exportar valida os ids e devolve o JSON; lista vazia vira 409 padronizado', async () => {
    expect((await EXPORT(post('/export', { ids: [] }), ctx)).status).toBe(400)
    expect((await EXPORT(post('/export', { ids: ['x'] }), ctx)).status).toBe(400)
    expect(mocks.exportRoutineAgents).not.toHaveBeenCalled()
    mocks.exportRoutineAgents.mockResolvedValue({ json: '{}', count: 1 })
    const res = await EXPORT(post('/export', { ids: [ID] }), ctx)
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ json: '{}', count: 1 })
    expect(mocks.exportRoutineAgents).toHaveBeenCalledWith([ID], expect.any(String))
    expect(mocks.admin).toHaveBeenCalled()
    mocks.exportRoutineAgents.mockRejectedValue(new DomainError(409, 'Nenhum agente para exportar', 'ROUTINE_EXPORT_EMPTY'))
    const empty = await EXPORT(post('/export', { ids: [ID] }), ctx)
    expect(empty.status).toBe(409)
    expect((await empty.json()).code).toBe('ROUTINE_EXPORT_EMPTY')
  })

  it('a prévia recusa o arquivo inválido (400) e repassa o válido sem gravar', async () => {
    expect((await PREVIEW(post('/import/preview', { agents: [{ name: 'Leitor', objective: 'x', extra: 1 }] }), ctx)).status).toBe(400)
    expect(mocks.previewRoutineImport).not.toHaveBeenCalled()
    mocks.previewRoutineImport.mockResolvedValue({ items: [] })
    const res = await PREVIEW(post('/import/preview', { $schema: 'opex-routine-agents', version: 1, agents: [agent] }), ctx)
    expect(res.status).toBe(200)
    expect(mocks.previewRoutineImport).toHaveBeenCalledWith({ $schema: 'opex-routine-agents', version: 1, agents: [agent] })
  })

  it('o Importar valida cada item (400) e responde 201 com os criados', async () => {
    expect((await IMPORT(post('/import', { total: 1, items: [] }), ctx)).status).toBe(400)
    expect((await IMPORT(post('/import', { total: 1, items: [{ key: 0, name: 'Leitor', agent: { ...agent, engine: 'opex' } }] }), ctx)).status).toBe(400)
    expect(mocks.importRoutineAgents).not.toHaveBeenCalled()
    mocks.importRoutineAgents.mockResolvedValue({ created: [{ id: ID, name: 'Leitor' }], failed: [] })
    const res = await IMPORT(post('/import', { total: 1, items: [{ key: 0, name: 'Leitor', agent }] }), ctx)
    expect(res.status).toBe(201)
    expect((await res.json()).data.created).toEqual([{ id: ID, name: 'Leitor' }])
    expect(mocks.importRoutineAgents).toHaveBeenCalledWith(expect.objectContaining({ total: 1, items: [expect.objectContaining({ key: 0, name: 'Leitor' })] }), expect.any(String))
  })
})
