import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Estado de merge do PR depois do turno de merge (OPE-266): enquanto o GitHub calcula (`mergeable: null`),
 * a leitura é repetida um número limitado de vezes antes de decidir.
 */

const mocks = vi.hoisted(() => ({ githubRequest: vi.fn() }))
vi.mock('@/features/github/client', () => ({ githubRequest: mocks.githubRequest }))

import { readPullMergeState } from '@/features/agentic/server/pull-merge-state'

const PENDING = { merged: false, merged_at: null, merge_commit_sha: null, mergeable: null, mergeable_state: 'unknown' }
const CONFLICT = { ...PENDING, mergeable: false, mergeable_state: 'dirty' }

beforeEach(() => {
  vi.clearAllMocks()
})

describe('readPullMergeState', () => {
  it('relê enquanto o GitHub calcula e devolve o conflito quando ele aparece', async () => {
    mocks.githubRequest.mockResolvedValueOnce(PENDING).mockResolvedValue(CONFLICT)
    const pull = await readPullMergeState('org/app', 7, { delayMs: 0 })
    expect(pull.mergeable).toBe(false)
    expect(mocks.githubRequest).toHaveBeenCalledTimes(2)
    expect(mocks.githubRequest).toHaveBeenCalledWith('/repos/org/app/pulls/7')
  })

  it('para depois do limite de leituras e devolve o último estado (sem decidir por suposição)', async () => {
    mocks.githubRequest.mockResolvedValue(PENDING)
    const pull = await readPullMergeState('org/app', 7, { attempts: 3, delayMs: 0 })
    expect(pull.mergeable).toBeNull()
    expect(mocks.githubRequest).toHaveBeenCalledTimes(3)
  })

  it('PR mergeado ou conflito já indicado pelo estado não relê', async () => {
    mocks.githubRequest.mockResolvedValue({ ...PENDING, merged: true })
    await readPullMergeState('org/app', 7, { delayMs: 0 })
    mocks.githubRequest.mockResolvedValue({ ...PENDING, mergeable_state: 'dirty' })
    await readPullMergeState('org/app', 7, { delayMs: 0 })
    expect(mocks.githubRequest).toHaveBeenCalledTimes(2)
  })
})
