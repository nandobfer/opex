import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fingerprintOf } from '@/lib/ssh/fingerprint'

/**
 * OPE-241: executor dos comandos dos ambientes por SSH direto (ssh2 mockado): saída, código de saída, timeout,
 * saída limitada, identidade do host divergente, conexão reaproveitada com limite de canais, nova tentativa
 * quando a conexão cai e o modo destacado.
 */


type Script = { stdout?: (string | Buffer)[]; stderr?: (string | Buffer)[]; exit?: number | null; hang?: boolean; dropConnection?: boolean }

const h = vi.hoisted(() => ({
  hostKey: Buffer.from('chave-do-host'),
  connects: 0,
  presentedKey: null as Buffer | null,
  authFails: false,
  scripts: [] as Script[],
  commands: [] as string[],
  stdins: [] as string[],
  connectHosts: [] as string[],
  deferChannel: null as null | (() => void),
  lastChannel: null as null | { closed: boolean; signal: ReturnType<typeof vi.fn> },
  active: 0,
  maxActive: 0,
  pending: [] as (() => void)[],
  hold: false,
  detached: vi.fn(),
}))

vi.mock('ssh2', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeChannel extends EventEmitter {
    stderr = new EventEmitter()
    closed = false
    signal = vi.fn()
    close() {
      if (this.closed) return
      this.closed = true
      h.active--
      this.emit('close', null)
    }
    end(data?: string) {
      if (data !== undefined) h.stdins.push(data)
    }
  }
  class Client extends EventEmitter {
    connect(config: { host: string; hostVerifier: (key: Buffer) => boolean }) {
      h.connects++
      h.connectHosts.push(config.host)
      queueMicrotask(() => {
        const ok = config.hostVerifier(h.presentedKey ?? h.hostKey)
        if (!ok) return this.emit('error', new Error('Host denied (verification failed)'))
        if (h.authFails) return this.emit('error', Object.assign(new Error('All configured authentication methods failed'), { level: 'client-authentication' }))
        this.emit('ready')
      })
    }
    exec(command: string, cb: (error: Error | undefined, channel: FakeChannel) => void) {
      h.commands.push(command)
      const script = h.scripts.shift() ?? { stdout: ['ok\n'], exit: 0 }
      const channel = new FakeChannel()
      h.active++
      h.maxActive = Math.max(h.maxActive, h.active)
      h.lastChannel = channel
      if (h.deferChannel === null && (h as { deferNext?: boolean }).deferNext) {
        ;(h as { deferNext?: boolean }).deferNext = false
        h.deferChannel = () => cb(undefined, channel)
        return
      }
      cb(undefined, channel)
      const finish = () => {
        if (script.dropConnection) {
          this.emit('close')
          return
        }
        if (script.hang) return
        for (const chunk of script.stdout ?? []) channel.emit('data', Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        for (const chunk of script.stderr ?? []) channel.stderr.emit('data', Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        channel.emit('exit', script.exit ?? 0)
        channel.closed = true
        h.active--
        channel.emit('close', script.exit ?? 0)
      }
      if (h.hold) h.pending.push(finish)
      else queueMicrotask(finish)
    }
    end() {
      this.emit('close')
    }
  }
  return { Client, utils: { parseKey: vi.fn() } }
})
vi.mock('@/features/local-docker/server/shell', () => ({
  builderDebug: { request: vi.fn(), response: vi.fn(), warn: vi.fn(), error: vi.fn() },
  HOST_OUTPUT_MAX: 2_000_000,
  lastLine: (output: string) => output.trim().split('\n').pop() ?? '',
}))
vi.mock('@/features/local-docker/server/detached', () => ({ runDetached: h.detached }))

import { closeAllSshConnections, createSshRunner, wrapCommand, type SshTarget } from '@/features/environments/server/ssh-runner'

const onMismatch = vi.fn(async () => {})
const target = (overrides: Partial<SshTarget> = {}): SshTarget => ({
  id: 'srv1',
  version: 'v1',
  creds: { host: '10.0.0.5', port: 22, username: 'deploy', auth: 'key', privateKey: 'KEY' },
  fingerprint: fingerprintOf(h.hostKey),
  onMismatch,
  ...overrides,
})

beforeEach(() => {
  Object.assign(h, { connects: 0, presentedKey: null, authFails: false, scripts: [], commands: [], stdins: [], connectHosts: [], deferChannel: null, deferNext: false, lastChannel: null, active: 0, maxActive: 0, pending: [], hold: false })
  vi.clearAllMocks()
})
afterEach(() => {
  closeAllSshConnections()
  vi.useRealTimers()
})

describe('executor SSH dos ambientes', () => {
  it('junta stdout e stderr, devolve o código de saída e manda a saída ao vivo; o comando roda em bash sob timeout', async () => {
    h.scripts.push({ stdout: ['linha 1\n'], stderr: ['aviso\n'], exit: 3 })
    const chunks: string[] = []
    const run = createSshRunner(async () => target())
    const result = await run("docker compose -p 'loja' ps", 120_000, { onOutput: (chunk) => chunks.push(chunk) })
    expect(result).toEqual({ exitCode: 3, output: 'linha 1\naviso' })
    expect(chunks).toEqual(['linha 1\n', 'aviso\n'])
    expect(h.commands[0]).toBe(wrapCommand("docker compose -p 'loja' ps", 120_000).command)
    expect(h.commands[0]).toContain('timeout -k 5 120 bash "$f" < /dev/null')
    expect(h.stdins[0]).toBe("docker compose -p 'loja' ps")
  })

  it('saída acima do teto vem cortada e marcada como incompleta', async () => {
    h.scripts.push({ stdout: ['a'.repeat(50), 'b'.repeat(50)], exit: 0 })
    const result = await createSshRunner(async () => target())('cat grande', 30_000, { maxOutput: 60 })
    expect(result.output).toHaveLength(60)
    expect(result.truncated).toBe(true)
  })

  it('timeout: passado o prazo, o canal fecha e o resultado vem sem código de saída', async () => {
    vi.useFakeTimers()
    h.scripts.push({ hang: true })
    const pending = createSshRunner(async () => target())('sleep 999', 1_000)
    await vi.advanceTimersByTimeAsync(11_500)
    await expect(pending).resolves.toMatchObject({ exitCode: null })
  })

  it('impressão digital divergente: n\u00e3o executa, grava o aviso no servidor e responde 409 com o que fazer', async () => {
    h.presentedKey = Buffer.from('outra-chave')
    const run = createSshRunner(async () => target())
    await expect(run('docker ps', 30_000)).rejects.toMatchObject({ status: 409, code: 'ENV_SERVER_HOST_KEY_MISMATCH', message: expect.stringContaining(fingerprintOf(Buffer.from('outra-chave'))) })
    expect(onMismatch).toHaveBeenCalledWith(fingerprintOf(Buffer.from('outra-chave')))
    expect(h.commands).toHaveLength(0)
  })

  it('autenticação recusada vira mensagem acionável (authorized_keys)', async () => {
    h.authFails = true
    await expect(createSshRunner(async () => target())('docker ps', 30_000)).rejects.toMatchObject({ status: 502, code: 'SSH_AUTH_KEY', message: expect.stringContaining('authorized_keys') })
  })

  it('reaproveita a conexão e limita os canais simultâneos (o resto espera na fila)', async () => {
    h.hold = true
    const run = createSshRunner(async () => target())
    const all = Promise.all(Array.from({ length: 12 }, (_, index) => run(`echo ${index}`, 30_000)))
    await vi.waitFor(() => expect(h.pending.length).toBe(8))
    expect(h.maxActive).toBe(8)
    h.hold = false
    while (h.pending.length) h.pending.shift()!()
    await vi.waitFor(() => expect(h.commands).toHaveLength(12))
    while (h.pending.length) h.pending.shift()!()
    await all
    expect(h.connects).toBe(1)
    expect(h.maxActive).toBeLessThanOrEqual(8)
  })

  it('servidor salvo de novo (outra vers\u00e3o): a conex\u00e3o antiga \u00e9 trocada', async () => {
    let version = 'v1'
    const run = createSshRunner(async () => target({ version }))
    await run('echo 1', 30_000)
    version = 'v2'
    await run('echo 2', 30_000)
    expect(h.connects).toBe(2)
  })

  it('leitura com retryOnLost: a conex\u00e3o caiu no meio, repete uma vez; sem a op\u00e7\u00e3o, falha', async () => {
    h.scripts.push({ dropConnection: true }, { stdout: ['ok\n'], exit: 0 })
    const run = createSshRunner(async () => target())
    await expect(run('docker ps', 30_000, { retryOnLost: true })).resolves.toMatchObject({ exitCode: 0, output: 'ok' })
    h.scripts.push({ dropConnection: true })
    await expect(run('docker ps', 30_000)).rejects.toThrow(/caiu no meio/)
  })

  it('canSend: envio recusado, nenhum comando vai ao servidor', async () => {
    const sent = h.commands.length
    await expect(createSshRunner(async () => target())('docker ps', 30_000, { canSend: async () => false })).resolves.toEqual({ exitCode: null, output: '', notSent: true })
    expect(h.commands).toHaveLength(sent)
  })

  it('conexão perdida e envio recusado antes da repetição: o comando não é repetido, e o primeiro envio segue incerto', async () => {
    h.scripts.push({ dropConnection: true })
    const sent = h.commands.length
    const canSend = vi.fn(async () => false).mockResolvedValueOnce(true)
    await expect(createSshRunner(async () => target())('docker compose up', 30_000, { retryOnLost: true, canSend })).resolves.toEqual({ exitCode: null, output: '', notSent: false, resent: true })
    expect(h.commands).toHaveLength(sent + 1)
  })

  it.each([
    ['no primeiro envio', false, { exitCode: null, output: '', notSent: true }],
    ['na repetição por conexão perdida', true, { exitCode: null, output: '', notSent: false, resent: true }],
  ] as const)('sinal abortado entre a aprovação do canSend e o envio (%s): o comando não sai', async (_name, lost, expected) => {
    if (lost) h.scripts.push({ dropConnection: true })
    const sent = h.commands.length
    const controller = new AbortController()
    const canSend = vi.fn(() => {
      const answer = Promise.resolve(true)
      void answer.then(() => controller.abort())
      return answer
    })
    if (lost) canSend.mockResolvedValueOnce(true)
    await expect(createSshRunner(async () => target())('docker compose up', 30_000, { retryOnLost: true, canSend, skipIfAborted: controller.signal })).resolves.toEqual(expected)
    expect(h.commands).toHaveLength(sent + (lost ? 1 : 0))
  })

  it('modo destacado passa pelo runDetached com o pr\u00f3prio executor SSH (mesmos jobs no host)', async () => {
    h.detached.mockResolvedValue({ exitCode: 0, output: 'feito' })
    const run = createSshRunner(async () => target())
    const result = await run('docker compose up -d', 300_000, { detached: true, jobId: 'deploy-1-3' })
    expect(result).toEqual({ exitCode: 0, output: 'feito' })
    const [short, command, options] = h.detached.mock.calls[0]!
    expect(command).toBe('docker compose up -d')
    expect(options).toMatchObject({ id: 'deploy-1-3', timeoutMs: 300_000 })
    await (short as (cmd: string, timeout: number) => Promise<unknown>)('cat job', 30_000)
    expect(h.stdins.at(-1)).toBe('cat job')
  })

  it('servidor sem prontid\u00e3o: o erro de quem carrega o alvo chega a quem chamou e nada conecta', async () => {
    const run = createSshRunner(async () => {
      throw Object.assign(new Error('Envie a chave SSH para gerenciar ambientes neste servidor'), { status: 409 })
    })
    await expect(run('docker ps', 30_000)).rejects.toMatchObject({ status: 409 })
    expect(h.connects).toBe(0)
  })

  it('F1: script maior que o limite de um argumento (compose gerenciado em base64) vai pela entrada padrão; a linha do sshd é curta', async () => {
    const compose = Buffer.from('x'.repeat(120 * 1024)).toString('base64')
    const script = `printf %s '${compose}' | base64 -d > docker-compose.yml`
    expect(script.length).toBeGreaterThan(128 * 1024)
    await createSshRunner(async () => target())(script, 30_000)
    expect(h.commands[0]!.length).toBeLessThan(400)
    expect(h.commands[0]).not.toContain(compose.slice(0, 50))
    expect(h.stdins[0]).toBe(script)
  })

  it('OPE-242: secretEnv vai pela entrada padrão antes do script (nunca na linha do sshd) e com modo destacado é recusado', async () => {
    const run = createSshRunner(async () => target())
    await run('git fetch', 30_000, { secretEnv: { OPEX_GIT_TOKEN: 'ghp_teste' }, redactedAs: 'git fetch (credencial pela entrada padrão)' })
    expect(h.commands[0]).not.toContain('ghp_teste')
    expect(h.stdins[0]).toBe('ghp_teste\ngit fetch')
    await expect(run('git fetch', 30_000, { secretEnv: { OPEX_GIT_TOKEN: 'ghp_teste' }, detached: true, jobId: 'x' })).rejects.toThrow(/destacado/)
  })

  it('F2: job destacado fica preso ao destino em que começou, mesmo com o servidor salvo com outro host no meio', async () => {
    let current = target()
    h.detached.mockImplementation(async (short: (cmd: string, timeout: number) => Promise<unknown>) => {
      await short('iniciar job', 30_000)
      current = target({ version: 'v2', creds: { ...current.creds, host: '10.9.9.9', username: 'outro' } })
      await short('consultar job', 30_000)
      await short('limpar job', 30_000)
      return { exitCode: 0, output: 'feito' }
    })
    const run = createSshRunner(async () => current)
    await run('docker compose up -d', 300_000, { detached: true, jobId: 'deploy-1-3' })
    expect(h.connectHosts).toEqual(['10.0.0.5'])
    expect(h.stdins).toEqual(['iniciar job', 'consultar job', 'limpar job'])
    // Comandos novos (fora do job) já vão ao destino novo.
    await run('docker ps', 30_000)
    expect(h.connectHosts).toEqual(['10.0.0.5', '10.9.9.9'])
  })

  it('F8: caractere UTF-8 dividido entre dois pacotes não se corrompe (stdout e stderr com decodificadores próprios)', async () => {
    const accented = Buffer.from('ação\n')
    const err = Buffer.from('é\n')
    h.scripts.push({ stdout: [accented.subarray(0, 2), accented.subarray(2)], stderr: [err.subarray(0, 1), err.subarray(1)], exit: 0 })
    const chunks: string[] = []
    const result = await createSshRunner(async () => target())('echo ação', 30_000, { onOutput: (chunk) => chunks.push(chunk) })
    expect(result.output).toBe('ação\né')
    expect(chunks.join('')).not.toContain('\uFFFD')
  })

  it('F9: cancelado antes de o canal chegar, o canal é fechado na hora e a saída dele é ignorada', async () => {
    ;(h as { deferNext?: boolean }).deferNext = true
    const controller = new AbortController()
    const pending = createSshRunner(async () => target())('sleep 999', 30_000, { signal: controller.signal })
    await vi.waitFor(() => expect(h.deferChannel).not.toBeNull())
    controller.abort()
    await expect(pending).resolves.toMatchObject({ exitCode: null })
    const chunks: string[] = []
    h.deferChannel!()
    expect(h.lastChannel!.closed).toBe(true)
    expect(h.lastChannel!.signal).toHaveBeenCalledWith('KILL')
    expect(chunks).toEqual([])
  })

  it('F9: prazo estourado antes de o canal chegar também fecha o canal quando ele chega', async () => {
    vi.useFakeTimers()
    ;(h as { deferNext?: boolean }).deferNext = true
    const pending = createSshRunner(async () => target())('sleep 999', 1_000)
    await vi.advanceTimersByTimeAsync(11_500)
    await expect(pending).resolves.toMatchObject({ exitCode: null })
    h.deferChannel!()
    expect(h.lastChannel!.closed).toBe(true)
  })
})
