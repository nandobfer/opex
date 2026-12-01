import { describe, expect, it, vi } from 'vitest'
import { runHostCommandFull, type HostShellClient } from '@/features/sentinel-agent/server/host-shell'

/**
 * Saída inteira do comando no host (OPE-232, revisão da prévia): o `runOpencodeShell` da lib lê só 20.000 caracteres
 * e faz `trim`; o diff grande chegava cortado. Aqui a saída é paginada pelo `cursor` do `shell.output`.
 */

function fakeClient(text: string, options: { cursorIsStart?: boolean } = {}) {
  const remove = vi.fn(async () => undefined)
  const output = vi.fn(async ({ cursor = 0, limit = 20_000 }: { cursor?: number; limit?: number }) => {
    const page = text.slice(cursor, cursor + limit)
    return { data: { output: page, cursor: options.cursorIsStart ? cursor : cursor + page.length, size: text.length, truncated: false } }
  })
  const client = {
    shell: {
      create: vi.fn(async () => ({ data: { id: 's1', status: 'exited', exit: 0 } })),
      get: vi.fn(async () => ({ data: { id: 's1', status: 'exited', exit: 0 } })),
      output,
      remove,
    },
  } as unknown as HostShellClient
  return { client, output, remove }
}

describe('runHostCommandFull', () => {
  it('junta as páginas pelo cursor e não faz trim', async () => {
    const text = `${'a'.repeat(45_000)}\n  \n`
    const { client, output, remove } = fakeClient(text)
    const result = await runHostCommandFull(client, '/w', 'git diff', { maxBytes: 400_000, timeoutMs: 1_000 })
    expect(result.output).toBe(text)
    expect(result.truncated).toBe(false)
    expect(result.exitCode).toBe(0)
    expect(output).toHaveBeenCalledTimes(3)
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('cursor que não avança (posição inicial da página): segue pelo tamanho lido', async () => {
    const text = 'b'.repeat(50_000)
    const { client } = fakeClient(text, { cursorIsStart: true })
    const result = await runHostCommandFull(client, '/w', 'git diff', { maxBytes: 400_000, timeoutMs: 1_000 })
    expect(result.output).toBe(text)
  })

  it('respeita o teto de bytes e marca como cortado', async () => {
    const { client } = fakeClient('c'.repeat(50_000))
    const result = await runHostCommandFull(client, '/w', 'git diff', { maxBytes: 30_000, timeoutMs: 1_000 })
    expect(result.output.length).toBe(30_000)
    expect(result.truncated).toBe(true)
  })

  it('remove o shell no finally mesmo quando a leitura falha', async () => {
    const { client, remove, output } = fakeClient('x')
    output.mockRejectedValueOnce(new Error('falhou'))
    await expect(runHostCommandFull(client, '/w', 'git diff', { maxBytes: 1_000, timeoutMs: 1_000 })).rejects.toThrow('falhou')
    expect(remove).toHaveBeenCalledTimes(1)
  })
})
