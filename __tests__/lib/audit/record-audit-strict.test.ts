import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuditLog } from '@/lib/db/models/AuditLog'
import { recordAuditStrict } from '@/lib/audit/record'

const entry = { userId: 'local', entidade: 'Tarefa', entidadeId: 't1', acao: 'ATUALIZAR' as const }

afterEach(() => vi.restoreAllMocks())

describe('recordAuditStrict', () => {
  it('entrega posterior mantém o id e a data da ação', async () => {
    const create = vi.spyOn(AuditLog, 'create').mockResolvedValue([] as never)
    const timestamp = new Date('2026-12-01T10:00:00Z')
    await recordAuditStrict({ ...entry, id: 'a'.repeat(24), timestamp })
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ _id: 'a'.repeat(24), timestamp }))
  })

  it('a falha chega a quem chamou', async () => {
    vi.spyOn(AuditLog, 'create').mockRejectedValue(new Error('banco fora'))
    await expect(recordAuditStrict(entry)).rejects.toThrow('banco fora')
  })
})
