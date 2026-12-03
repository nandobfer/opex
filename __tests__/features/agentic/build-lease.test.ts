import { beforeEach, describe, expect, it, vi } from 'vitest'

/** OPE-242 (F8): a reserva da fila de um servidor remoto entre processos, presa ao job remoto do build. */

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn() }))
vi.mock('@/lib/db/models/BuildLease', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { BuildLease: memoryModel() }
})

import { BuildLease } from '@/lib/db/models/BuildLease'
import { acquireBuildLease, isBuildLeased, releaseBuildLease } from '@/features/agentic/server/build-lease'

const leases = BuildLease as unknown as { docs: Record<string, unknown>[] }
const KEY = 'server:a'

beforeEach(() => {
  leases.docs.length = 0
})

/** A produção reiniciou no meio do build: a reserva venceu, mas o job dela pode seguir rodando no servidor. */
const expired = (jobId: string | null) => leases.docs.push({ _id: 'l1', key: KEY, owner: 'producao', jobId, expiresAt: new Date(Date.now() - 1_000) })

describe('acquireBuildLease', () => {
  it('reserva viva de outro processo segura a fila', async () => {
    leases.docs.push({ _id: 'l1', key: KEY, owner: 'producao', jobId: 'job-1', expiresAt: new Date(Date.now() + 30_000) })
    expect(await acquireBuildLease(KEY, 'previa', { jobId: 'job-2', isJobAlive: async () => false })).toBe(false)
    expect(await isBuildLeased(KEY)).toBe(true)
  })

  it('vencida com o job original ainda vivo: outro job espera (a pr\u00e9via n\u00e3o builda por cima)', async () => {
    expired('job-1')
    const isJobAlive = vi.fn(async () => true)
    expect(await acquireBuildLease(KEY, 'previa', { jobId: 'job-2', isJobAlive })).toBe(false)
    expect(isJobAlive).toHaveBeenCalledWith('job-1')
    expect(leases.docs[0]).toMatchObject({ owner: 'producao' })
  })

  it('sem saber se o job vive (servidor inalcan\u00e7\u00e1vel): espera', async () => {
    expired('job-1')
    expect(await acquireBuildLease(KEY, 'previa', { jobId: 'job-2', isJobAlive: async () => Promise.reject(new Error('ssh')) })).toBe(false)
  })

  it('vencida com o job terminado: outro job pega a fila', async () => {
    expired('job-1')
    expect(await acquireBuildLease(KEY, 'previa', { jobId: 'job-2', isJobAlive: async () => false })).toBe(true)
    expect(leases.docs).toHaveLength(1)
    expect(leases.docs[0]).toMatchObject({ owner: 'previa', jobId: 'job-2' })
    await releaseBuildLease(KEY, 'previa')
    expect(leases.docs).toHaveLength(0)
  })

  it('o mesmo job (a retomada do deploy depois do rein\u00edcio) retoma a fila na hora, mesmo com ele vivo', async () => {
    expired('job-1')
    const isJobAlive = vi.fn(async () => true)
    expect(await acquireBuildLease(KEY, 'producao-reiniciada', { jobId: 'job-1', isJobAlive })).toBe(true)
    expect(isJobAlive).not.toHaveBeenCalled()
  })
})
