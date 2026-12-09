import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * OPE-265 (revisão da v2, F1): uma conexão aberta do portal (o log ao vivo do deploy) confere de novo o próprio usuário,
 * não só o cliente: ativo e ainda com vínculo ao cliente. A pré-visualização do dono não tem usuário de cliente.
 */

const USER = 'a'.repeat(24)

const mocks = vi.hoisted(() => ({
  user: null as { active?: boolean; memberships?: { clientId: string; admin?: boolean }[] } | null,
  findById: vi.fn(),
}))

vi.mock('next/headers', () => ({ cookies: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(async () => undefined) }))
vi.mock('@/lib/db/models/User', () => ({
  User: {
    findById: (id: string) => {
      mocks.findById(id)
      return { select: () => ({ lean: async () => mocks.user }) }
    },
  },
}))

import { clientActorStillValid } from '@/features/auth/server/context'

const actor = (overrides: Record<string, unknown> = {}) => ({ userId: USER, preview: false, client: { _id: 'cli1' }, ...overrides }) as never

beforeEach(() => {
  vi.clearAllMocks()
  mocks.user = { active: true, memberships: [{ clientId: 'cli1' }] }
})

describe('clientActorStillValid', () => {
  it('usuário ativo e no cliente: vale', async () => {
    expect(await clientActorStillValid(actor())).toBe(true)
    expect(mocks.findById).toHaveBeenCalledWith(USER)
  })

  it('usuário tirado do cliente (o cliente segue ativo), desativado ou removido: não vale', async () => {
    mocks.user = { active: true, memberships: [{ clientId: 'outro' }] }
    expect(await clientActorStillValid(actor())).toBe(false)
    mocks.user = { active: false, memberships: [{ clientId: 'cli1' }] }
    expect(await clientActorStillValid(actor())).toBe(false)
    mocks.user = null
    expect(await clientActorStillValid(actor())).toBe(false)
    expect(await clientActorStillValid(actor({ userId: 'nao-e-id' }))).toBe(false)
  })

  it('pré-visualização do dono: vale sem consultar usuário', async () => {
    mocks.user = null
    expect(await clientActorStillValid(actor({ preview: true }))).toBe(true)
    expect(mocks.findById).not.toHaveBeenCalled()
  })
})
