import { describe, expect, it, vi } from 'vitest'
import { outputTail, releasePreviewBuild, runPreviewBuild } from '@/features/agentic/server/preview-build'
import { detachedReleaseCommand } from '@/features/local-docker/detached-commands'
import type { HostRunner } from '@/features/local-docker/server/shell'

/**
 * Build da prévia rodado pelo app: o comando vai desacoplado para o host (mesmo job na retomada), a
 * saída chega aos pedaços para a aba Build e o final dela volta para a correção do agente.
 */

describe('runPreviewBuild', () => {
  it('roda desacoplado com o job informado, repassa a saída ao vivo e devolve o código e o final', async () => {
    const onOutput = vi.fn()
    const run = vi.fn<HostRunner>(async (_command, _timeout, options) => {
      options?.onOutput?.('#1 building\n')
      options?.onOutput?.('ERROR: failed to solve\n')
      return { exitCode: 1, output: '#1 building\nERROR: failed to solve' }
    })
    const signal = new AbortController().signal
    const result = await runPreviewBuild({ run: 'cd /w && docker compose up -d --build', jobId: 'build-1', timeoutMs: 60_000, signal, onOutput }, run)
    expect(run).toHaveBeenCalledWith('cd /w && docker compose up -d --build', 60_000, expect.objectContaining({ detached: true, jobId: 'build-1', signal }))
    expect(onOutput.mock.calls.map(([chunk]) => chunk)).toEqual(['#1 building\n', 'ERROR: failed to solve\n'])
    expect(result).toEqual({ exitCode: 1, tail: '#1 building\nERROR: failed to solve' })
  })

  it('comando que não terminou (cancelado ou sumiu do host) devolve exitCode null', async () => {
    const run: HostRunner = async () => ({ exitCode: null, output: '' })
    expect(await runPreviewBuild({ run: 'x', jobId: 'build-2', timeoutMs: 1_000, signal: new AbortController().signal, onOutput: vi.fn() }, run)).toEqual({ exitCode: null, tail: '' })
  })
})

describe('retomada e limpeza do job', () => {
  it('mantém o job no host e, na retomada, só acompanha', async () => {
    const run = vi.fn<HostRunner>(async () => ({ exitCode: 0, output: '' }))
    await runPreviewBuild({ run: 'x', jobId: 'build-3', timeoutMs: 1_000, signal: new AbortController().signal, onOutput: vi.fn(), follow: true }, run)
    expect(run.mock.calls[0]![2]).toMatchObject({ keep: true, follow: true })
  })

  it('início sem confirmação: repete com o mesmo job e, sem resposta, devolve o fim como desconhecido (nunca como falha do build)', async () => {
    vi.useFakeTimers()
    try {
      const run = vi.fn<HostRunner>(async () => ({ exitCode: 1, output: 'sem resposta', outcomeUnknown: true }))
      const job = runPreviewBuild({ run: 'x', jobId: 'build-5', timeoutMs: 1_000, signal: new AbortController().signal, onOutput: vi.fn() }, run)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(await job).toEqual({ exitCode: null, tail: 'sem resposta', outcomeUnknown: true })
      expect(run.mock.calls.map(([, , options]) => options?.jobId)).toEqual(['build-5', 'build-5', 'build-5'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('recusa do reenvio depois de um início incerto: não vira falha do build', async () => {
    vi.useFakeTimers()
    try {
      const run = vi.fn<HostRunner>(async () => ({ exitCode: 1, output: 'lock: permissão negada' })).mockResolvedValueOnce({ exitCode: null, output: '', outcomeUnknown: true })
      const job = runPreviewBuild({ run: 'x', jobId: 'build-7', timeoutMs: 1_000, signal: new AbortController().signal, onOutput: vi.fn() }, run)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(await job).toEqual({ exitCode: null, tail: 'lock: permissão negada', outcomeUnknown: true })
      expect(run.mock.calls.map(([, , options]) => options?.maybeStarted)).toEqual([undefined, true, true])
    } finally {
      vi.useRealTimers()
    }
  })

  it('recusa do primeiro envio: o desfecho é conhecido', async () => {
    const run = vi.fn<HostRunner>(async () => ({ exitCode: 1, output: 'sem espaço' }))
    expect(await runPreviewBuild({ run: 'x', jobId: 'build-8', timeoutMs: 1_000, signal: new AbortController().signal, onOutput: vi.fn() }, run)).toEqual({ exitCode: 1, tail: 'sem espaço' })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('fim desconhecido de um job já confirmado: devolve na hora, sem chamar o início de novo', async () => {
    const run = vi.fn<HostRunner>(async (_command, _timeout, options) => {
      options?.onFollowing?.()
      return { exitCode: null, output: '', outcomeUnknown: true }
    })
    expect(await runPreviewBuild({ run: 'x', jobId: 'build-6', timeoutMs: 1_000, signal: new AbortController().signal, onOutput: vi.fn() }, run)).toEqual({ exitCode: null, tail: '', outcomeUnknown: true })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('repassa o aviso de envio ao executor', async () => {
    const run = vi.fn<HostRunner>(async () => ({ exitCode: 0, output: '' }))
    const beforeStart = vi.fn(async () => undefined)
    await runPreviewBuild({ run: 'x', jobId: 'build-4', timeoutMs: 1_000, signal: new AbortController().signal, onOutput: vi.fn(), beforeStart }, run)
    expect(run.mock.calls[0]![2]).toMatchObject({ beforeStart })
  })

  it('a limpeza encerra e apaga o job, diz se o host confirmou e nunca lança', async () => {
    const run = vi.fn<HostRunner>(async () => ({ exitCode: 0, output: '' }))
    expect(await releasePreviewBuild('build-3', run)).toBe(true)
    expect(run.mock.calls[0]![0]).toBe(detachedReleaseCommand('build-3'))
    await expect(releasePreviewBuild('build-3', async () => Promise.reject(new Error('fora')))).resolves.toBe(false)
    expect(await releasePreviewBuild('build-3', async () => ({ exitCode: 1, output: '' }))).toBe(false)
    expect(await releasePreviewBuild('build-3', async () => ({ exitCode: null, output: '' }))).toBe(false)
  })
})

describe('outputTail', () => {
  it('fica com as últimas linhas, sem as cores do terminal e com as atualizações de progresso em linhas', () => {
    const output = `${Array.from({ length: 200 }, (_, i) => `linha ${i}`).join('\n')}\n\x1b[31mERRO\x1b[0m\rfim`
    const tail = outputTail(output, 3)
    expect(tail).toBe('linha 199\nERRO\nfim')
  })
})
