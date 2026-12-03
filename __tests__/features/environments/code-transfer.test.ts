import { PassThrough, Writable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ connected: [] as string[], loadOpex: vi.fn(), loadServer: vi.fn() }))
vi.mock('@/features/environments/server/servers', () => ({ loadOpexTarget: h.loadOpex, loadServerTarget: h.loadServer }))
vi.mock('@/features/environments/server/ssh-client', async () => {
  const { PassThrough } = await import('node:stream')
  return {
    // Um cliente SSH falso: o `git archive` termina na hora; o `tar` termina quando a entrada acaba.
    connectSsh: async (creds: { host: string }) => {
      h.connected.push(creds.host)
      return {
        on: () => undefined,
        end: () => undefined,
        exec: (command: string, done: (error: Error | null, channel: unknown) => void) => {
          const channel = Object.assign(new PassThrough(), { stderr: new PassThrough(), close: () => undefined })
          if (command.includes('archive')) {
            setImmediate(() => {
              channel.end(Buffer.from('codigo'))
              channel.emit('exit', 0)
              setImmediate(() => channel.emit('close'))
            })
          } else {
            channel.resume()
            channel.on('finish', () => {
              channel.emit('exit', 0)
              channel.emit('close')
            })
          }
          done(null, channel)
        },
      }
    },
  }
})

import { streamBetween, transferCentralCode, TransferError, type StreamChannel, type StreamEndpoint } from '@/features/environments/server/code-transfer'

/** OPE-242: transferência do código pelo Opex — os bytes de um canal ao outro, progresso, erros dos dois lados e cancelamento. */

function channel(options: { exit?: number | null; hold?: boolean } = {}) {
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const received: Buffer[] = []
  let resolveExit!: (code: number | null) => void
  const exit = new Promise<number | null>((resolve) => (resolveExit = resolve))
  const stdin = new Writable({
    write(chunk: Buffer, _encoding, done) {
      received.push(chunk)
      done()
    },
    final(done) {
      if (!options.hold) resolveExit(options.exit ?? 0)
      done()
    },
  })
  const closed = vi.fn(() => resolveExit(null))
  const value: StreamChannel = { stdout, stdin, stderr, exit, close: closed }
  return { value, stdout, stderr, received, finish: (code: number | null) => resolveExit(code), closed }
}

const endpoint = (label: string, ch: StreamChannel): StreamEndpoint => ({ label, open: async () => ch })

describe('streamBetween', () => {
  it('passa os bytes da origem ao destino, conta e informa o progresso', async () => {
    const source = channel()
    const dest = channel()
    const progress: number[] = []
    const job = streamBetween(endpoint('Opex', source.value), 'archive', endpoint('Produção', dest.value), 'tar', { onProgress: (bytes) => progress.push(bytes) })
    await new Promise((resolve) => setImmediate(resolve))
    source.stdout.write(Buffer.alloc(1000, 1))
    source.stdout.write(Buffer.alloc(500, 2))
    source.stdout.end()
    source.finish(0)
    const result = await job
    expect(result.bytes).toBe(1500)
    expect(Buffer.concat(dest.received).length).toBe(1500)
    expect(progress.at(-1)).toBe(1500)
  })

  it('falha na origem: erro com a última linha dela, e o destino é fechado', async () => {
    const source = channel()
    const dest = channel({ hold: true })
    const job = streamBetween(endpoint('O Servidor do Opex', source.value), 'archive', endpoint('Produção', dest.value), 'tar')
    await new Promise((resolve) => setImmediate(resolve))
    source.stderr.write('fatal: not a valid object name\n')
    source.stdout.end()
    source.finish(128)
    await expect(job).rejects.toThrow(/O Servidor do Opex falhou ao gerar o código \(código 128\): fatal: not a valid object name/)
    expect(dest.closed).toHaveBeenCalled()
  })

  it('falha no destino: erro com a última linha do destino', async () => {
    const source = channel()
    const dest = channel({ exit: 2 })
    const job = streamBetween(endpoint('Opex', source.value), 'archive', endpoint('Produção', dest.value), 'tar')
    await new Promise((resolve) => setImmediate(resolve))
    dest.stderr.write('tar: disco cheio\n')
    source.stdout.end()
    source.finish(0)
    await expect(job).rejects.toThrow(/Produção falhou ao receber o código \(código 2\): tar: disco cheio/)
  })

  it('cancelar fecha os dois canais e falha como cancelada', async () => {
    const source = channel({ hold: true })
    const dest = channel({ hold: true })
    const controller = new AbortController()
    const job = streamBetween(endpoint('Opex', source.value), 'archive', endpoint('Produção', dest.value), 'tar', { signal: controller.signal })
    await new Promise((resolve) => setImmediate(resolve))
    controller.abort()
    await expect(job).rejects.toBeInstanceOf(TransferError)
    expect(source.closed).toHaveBeenCalled()
    expect(dest.closed).toHaveBeenCalled()
  })
})

describe('transferCentralCode (F6)', () => {
  const target = (host: string) => ({ creds: { host, port: 22, username: 'u' }, fingerprint: `SHA256:${host}` }) as never

  it('usa as duas pontas presas pelo deploy, mesmo com o cadastro mudado no meio (n\u00e3o rel\u00ea os alvos)', async () => {
    h.connected.length = 0
    // O cadastro agora aponta para outro host: a transfer\u00eancia n\u00e3o pode ir para l\u00e1.
    h.loadServer.mockResolvedValue(target('host-novo'))
    h.loadOpex.mockResolvedValue(target('opex-novo'))
    await transferCentralCode({ repo: '/r', sha: 'f'.repeat(40), environmentId: 'e1', serverId: 'a'.repeat(24), serverName: 'Produ\u00e7\u00e3o', source: target('opex-preso'), dest: target('host-preso') })
    expect(h.loadServer).not.toHaveBeenCalled()
    expect(h.loadOpex).not.toHaveBeenCalled()
    expect(h.connected.sort()).toEqual(['host-preso', 'opex-preso'])
  })
})
