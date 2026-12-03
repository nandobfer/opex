import { beforeEach, describe, expect, it, vi } from 'vitest'

/** OPE-242 (F8): a reserva da fila de um servidor remoto entre processos, presa ao job remoto do build. */

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn() }))
vi.mock('@/lib/db/models/BuildLease', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { BuildLease: memoryModel() }
})

import { BuildLease } from '@/lib/db/models/BuildLease'
import { acquireBuildLease, BuildQueueBlockedError, isBuildLeased, releaseBuildLease, releaseStaleBuildLease, renewBuildLease, staleBuildLease } from '@/features/agentic/server/build-lease'
import { remoteBuildJob } from '@/features/environments/server/access'

const leases = BuildLease as unknown as { docs: Record<string, unknown>[] }
const KEY = 'server:a'
const jobLocation = 'a'.repeat(64)

beforeEach(() => {
  leases.docs.length = 0
})

/** A produção reiniciou no meio do build: a reserva venceu, mas o job dela pode seguir rodando no servidor. */
const expired = (jobId: string | null) => leases.docs.push({ _id: 'l1', key: KEY, owner: 'producao', jobId, jobLocation, expiresAt: new Date(Date.now() - 1_000) })

describe('acquireBuildLease', () => {
  it('reserva viva de outro processo segura a fila', async () => {
    leases.docs.push({ _id: 'l1', key: KEY, owner: 'producao', jobId: 'job-1', expiresAt: new Date(Date.now() + 30_000) })
    expect(await acquireBuildLease(KEY, 'previa', { jobId: 'job-2', isJobAlive: async () => false })).toBe(false)
    expect(await isBuildLeased(KEY)).toBe(true)
  })

  it('vencida com o job original ainda vivo: outro job espera (a pr\u00e9via n\u00e3o builda por cima)', async () => {
    expired('job-1')
    const isJobAlive = vi.fn(async () => true)
    expect(await acquireBuildLease(KEY, 'previa', { jobId: 'job-2', jobLocation, isJobAlive })).toBe(false)
    expect(isJobAlive).toHaveBeenCalledWith('job-1')
    expect(leases.docs[0]).toMatchObject({ owner: 'producao' })
  })

  it('sem saber se o job vive (servidor inalcan\u00e7\u00e1vel): espera', async () => {
    expired('job-1')
    expect(await acquireBuildLease(KEY, 'previa', { jobId: 'job-2', jobLocation, isJobAlive: async () => Promise.reject(new Error('ssh')) })).toBe(false)
  })

  it('vencida com o job terminado: outro job pega a fila', async () => {
    expired('job-1')
    expect(await acquireBuildLease(KEY, 'previa', { jobId: 'job-2', jobLocation, isJobAlive: async () => false })).toBe(true)
    expect(leases.docs).toHaveLength(1)
    expect(leases.docs[0]).toMatchObject({ owner: 'previa', jobId: 'job-2' })
    await releaseBuildLease(KEY, 'previa')
    expect(leases.docs).toHaveLength(0)
  })

  it('o mesmo job (a retomada do deploy depois do rein\u00edcio) retoma a fila na hora, mesmo com ele vivo', async () => {
    expired('job-1')
    const isJobAlive = vi.fn(async () => true)
    expect(await acquireBuildLease(KEY, 'producao-reiniciada', { jobId: 'job-1', jobLocation, isJobAlive })).toBe(true)
    expect(isJobAlive).not.toHaveBeenCalled()
  })

  it('F8/F11: após trocar a conta SSH, não procura o job no HOME da conta nova nem espera para sempre: para com o diagnóstico', async () => {
    leases.docs.push({ _id: 'l1', key: KEY, owner: 'producao', jobId: 'job-1', jobLocation, jobAccount: 'deploy-a', expiresAt: new Date(Date.now() - 1_000) })
    const newAccount = vi.fn(async (command: string) => ({ exitCode: 0, output: command.includes('/pid') ? 'gone' : `${'b'.repeat(64)}  -\ndeploy-b` }))
    for (const id of ['job-2', 'job-1']) {
      const job = await remoteBuildJob(newAccount, id)
      expect(job.jobAccount).toBe('deploy-b')
      const blocked = await acquireBuildLease(KEY, 'previa', job).catch((error: unknown) => error)
      expect(blocked).toBeInstanceOf(BuildQueueBlockedError)
      expect((blocked as BuildQueueBlockedError).message).toMatch(/job job-1, iniciado pela conta SSH deploy-a.*Liberar a fila/)
    }
    expect(newAccount.mock.calls.every(([command]) => !command.includes('/pid'))).toBe(true)
    expect(leases.docs[0]).toMatchObject({ owner: 'producao', jobId: 'job-1' })
    const originalAccount = vi.fn(async (command: string) => ({ exitCode: 0, output: command.includes('/pid') ? 'alive' : `${jobLocation}  -` }))
    expect(await acquireBuildLease(KEY, 'previa', await remoteBuildJob(originalAccount, 'job-2'))).toBe(false)
    expect(originalAccount).toHaveBeenCalledTimes(2)
  })

  it('F11: reserva antiga sem a identidade do local também para com o diagnóstico (sem espera infinita)', async () => {
    leases.docs.push({ _id: 'l1', key: KEY, owner: 'producao', jobId: 'job-1', expiresAt: new Date(Date.now() - 1_000) })
    await expect(acquireBuildLease(KEY, 'previa', { jobId: 'job-2', jobLocation, isJobAlive: async () => false })).rejects.toBeInstanceOf(BuildQueueBlockedError)
  })

  it('F11: liberar a fila é explícito, só tira a reserva vencida daquele job e, depois, o próximo build segue', async () => {
    leases.docs.push({ _id: 'l1', key: KEY, owner: 'producao', jobId: 'job-1', jobLocation, jobAccount: 'deploy-a', expiresAt: new Date(Date.now() - 1_000) })
    expect(await staleBuildLease(KEY)).toMatchObject({ jobId: 'job-1', jobAccount: 'deploy-a' })
    const next = { jobId: 'job-2', jobLocation: 'b'.repeat(64), jobAccount: 'deploy-b' }
    await expect(acquireBuildLease(KEY, 'previa', next)).rejects.toBeInstanceOf(BuildQueueBlockedError)
    // Outro job ou a reserva renovada no meio: nada muda.
    expect(await releaseStaleBuildLease(KEY, 'job-9')).toBe(false)
    leases.docs[0]!.expiresAt = new Date(Date.now() + 30_000)
    expect(await releaseStaleBuildLease(KEY, 'job-1')).toBe(false)
    expect(await staleBuildLease(KEY)).toBeNull()
    leases.docs[0]!.expiresAt = new Date(Date.now() - 1_000)
    // O dono conferiu no servidor que o job terminou e liberou.
    expect(await releaseStaleBuildLease(KEY, 'job-1')).toBe(true)
    expect(await acquireBuildLease(KEY, 'previa', next)).toBe(true)
    expect(leases.docs[0]).toMatchObject({ owner: 'previa', jobId: 'job-2', jobAccount: 'deploy-b' })
  })

  it('F9: não toma a reserva renovada enquanto a consulta SSH estava em andamento', async () => {
    expired('job-1')
    const isJobAlive = vi.fn(async () => {
      expect(await renewBuildLease(KEY, 'producao')).toBe(true)
      return false // A resposta em trânsito ainda diz que o job não existia.
    })
    const next = { jobId: 'job-2', jobLocation, isJobAlive }
    expect(await acquireBuildLease(KEY, 'previa', next)).toBe(false)
    expect(await acquireBuildLease(KEY, 'previa', next)).toBe(false)
    expect(isJobAlive).toHaveBeenCalledTimes(1)
    expect(leases.docs[0]).toMatchObject({ owner: 'producao', jobId: 'job-1' })
  })
})
