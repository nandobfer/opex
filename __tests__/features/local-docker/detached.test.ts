import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { detachedCancelCommand, detachedPollCommand, detachedReleaseCommand, detachedStartCommand, parseDetachedPoll } from '@/features/local-docker/detached-commands'
import { runDetached } from '@/features/local-docker/server/detached'
import { HostShellLostError, type HostRunner } from '@/features/local-docker/server/shell'

/**
 * Executor desacoplado do Builder Machine: o comando longo roda em segundo plano no host e o app
 * acompanha por consultas curtas — o OpenCode descartar um shell no meio não derruba o comando.
 */

const b64 = (text: string | Buffer) => Buffer.from(text).toString('base64')
const pollOutput = (exit: number | null, size: number, chunk: string | Buffer) => `exit=${exit ?? ''}\nsize=${size}\n---\n${b64(chunk)}`

/** Host falso: guarda a saída do job e responde às consultas pelo deslocamento pedido. */
function fakeHost(options: { output: Buffer; exitAfterPolls: number; exitCode?: number; lostPolls?: number[] }) {
  let polls = 0
  const calls: string[] = []
  const run: HostRunner = vi.fn(async (command: string) => {
    calls.push(command)
    if (command.includes('base64 -d >')) return { exitCode: 0, output: 'started' }
    if (command.startsWith('d=')) {
      polls += 1
      if (options.lostPolls?.includes(polls)) throw new HostShellLostError(`sh_${polls}`)
      const offset = Number(/tail -c \+(\d+)/.exec(command)![1]) - 1
      const done = polls >= options.exitAfterPolls
      const visible = done ? options.output : options.output.subarray(0, Math.min(options.output.length, polls * 4))
      return { exitCode: 0, output: pollOutput(done ? (options.exitCode ?? 0) : null, visible.length, visible.subarray(offset, offset + 5)) }
    }
    return { exitCode: 0, output: '' }
  })
  return { run, calls }
}

describe('comandos do job', () => {
  it('início idempotente com setsid/timeout e o comando em base64; consulta pelo deslocamento; cancelamento do grupo', () => {
    const start = detachedStartCommand('env-1', 'docker compose up -d', 90)
    expect(start).toContain('mkdir -p "$HOME/.cache/opex/jobs/env-1"')
    expect(start).toContain('if [ -s "$HOME/.cache/opex/jobs/env-1"/pid ]; then echo started;')
    expect(start).toContain(`printf %s '${b64('docker compose up -d')}' | base64 -d`)
    expect(start).toContain('setsid nohup sh -c \'timeout 90 bash "$0/cmd.sh"')
    expect(detachedPollCommand('env-1', 10)).toContain('tail -c +11 "$d/out"')
    const cancel = detachedCancelCommand('env-1')
    expect(cancel).toContain('kill -TERM -- -"$p"')
    // O `timeout` sai do grupo do `sh` (setpgid): o grupo dele também recebe o TERM.
    expect(cancel).toContain('for c in $(pgrep -P "$p" 2>/dev/null); do kill -TERM -- -"$c"')
    // Regressão: com o `sh` morto ninguém gravaria o `exit` — o cancelamento fecha o job.
    expect(cancel).toContain('[ -f "$HOME/.cache/opex/jobs/env-1"/exit ] || { echo 143 >')
    expect(() => detachedStartCommand('x; rm -rf /', 'true', 1)).toThrow('Id de job inválido')
  })

  it('parser: código, tamanho, pedaço em base64 e job sumido', () => {
    expect(parseDetachedPoll(pollOutput(null, 3, 'abc'))).toMatchObject({ missing: false, exitCode: null, size: 3 })
    expect(parseDetachedPoll(pollOutput(2, 3, 'abc')).chunk.toString()).toBe('abc')
    expect(parseDetachedPoll(pollOutput(2, 3, 'abc')).exitCode).toBe(2)
    expect(parseDetachedPoll('missing=1\n').missing).toBe(true)
  })
})

describe('runDetached', () => {
  it('acompanha até o fim: saída inteira (UTF-8 dividido entre pedaços) e o código de saída', async () => {
    const output = Buffer.from('Construindo ação…\nImagem pronta ✓\n')
    const host = fakeHost({ output, exitAfterPolls: 3, exitCode: 0 })
    const chunks: string[] = []
    const result = await runDetached(host.run, 'docker build .', { id: 'job-1', timeoutMs: 60_000, pollMs: 1, onOutput: (chunk) => chunks.push(chunk) })
    expect(result).toEqual({ exitCode: 0, output: 'Construindo ação…\nImagem pronta ✓' })
    expect(chunks.join('')).toBe(output.toString())
    expect(host.calls.at(-1)).toBe('rm -rf "$HOME/.cache/opex/jobs/job-1"')
  })

  it('regressão: o OpenCode descarta o shell da consulta ("Shell command not found") e o comando segue', async () => {
    const host = fakeHost({ output: Buffer.from('push ok\n'), exitAfterPolls: 4, exitCode: 0, lostPolls: [1, 2] })
    const result = await runDetached(host.run, 'docker push', { id: 'job-2', timeoutMs: 60_000, pollMs: 1 })
    expect(result).toEqual({ exitCode: 0, output: 'push ok' })
  })

  it('código de erro do comando volta como está', async () => {
    const host = fakeHost({ output: Buffer.from('falhou\n'), exitAfterPolls: 1, exitCode: 2 })
    expect(await runDetached(host.run, 'false', { id: 'job-3', timeoutMs: 60_000, pollMs: 1 })).toEqual({ exitCode: 2, output: 'falhou' })
  })

  it('regressão: abort cancela e termina assim que o cancelamento fecha o job (sem esperar o prazo)', async () => {
    const controller = new AbortController()
    let cancelled = false
    const run: HostRunner = vi.fn(async (command: string) => {
      if (command.includes('base64 -d >')) return { exitCode: 0, output: 'started' }
      if (command.includes('kill -TERM')) {
        cancelled = true
        return { exitCode: 0, output: '' }
      }
      // O comando nunca termina sozinho: só o cancelamento grava o `exit`.
      if (command.startsWith('d=')) return { exitCode: 0, output: pollOutput(cancelled ? 143 : null, 0, '') }
      return { exitCode: 0, output: '' }
    })
    const job = runDetached(run, 'sleep 600', { id: 'job-4', timeoutMs: 600_000, pollMs: 1, signal: controller.signal })
    await new Promise((resolve) => setTimeout(resolve, 10))
    controller.abort()
    const started = Date.now()
    expect((await job).exitCode).toBe(143)
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('cancelamento sem o `exit` (comando de cancelar falhou): desiste depois da folga, sem esperar o prazo', async () => {
    vi.useFakeTimers()
    try {
      const controller = new AbortController()
      controller.abort()
      const run: HostRunner = vi.fn(async (command: string) => (command.includes('base64 -d >') ? { exitCode: 0, output: 'started' } : command.startsWith('d=') ? { exitCode: 0, output: pollOutput(null, 0, '') } : { exitCode: 0, output: '' }))
      const job = runDetached(run, 'sleep 600', { id: 'job-7', timeoutMs: 600_000, pollMs: 1_000, signal: controller.signal })
      await vi.advanceTimersByTimeAsync(20_000)
      expect((await job).exitCode).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancelado antes do envio: o início não vai ao host, e o fim é conhecido se o host não tem o job', async () => {
    const controller = new AbortController()
    const run = vi.fn<HostRunner>(async (command) => (command.startsWith('d=') ? { exitCode: 0, output: 'missing=1\n' } : { exitCode: 0, output: '' }))
    const onFollowing = vi.fn()
    // O cancelamento chega enquanto o envio é autorizado.
    const result = await runDetached(run, 'docker build .', { id: 'job-13', timeoutMs: 60_000, pollMs: 1, signal: controller.signal, beforeStart: async () => controller.abort(), onFollowing })
    expect(result).toEqual({ exitCode: null, output: '' })
    expect(run.mock.calls.some(([command]) => command.includes('base64 -d >'))).toBe(false)
    expect(onFollowing).not.toHaveBeenCalled()
  })

  it.each([
    ['sem código de saída', async () => ({ exitCode: null, output: '' })],
    ['com o canal caindo', async () => Promise.reject(new Error('fetch failed'))],
  ] as const)('cancelado com o início sem confirmação (%s): encerra o job no host em vez de deixá-lo rodando', async (_name, lost) => {
    const controller = new AbortController()
    let cancelled = false
    const run: HostRunner = async (command) => {
      if (command.includes('base64 -d >')) {
        controller.abort()
        return lost()
      }
      if (command.includes('kill -TERM')) cancelled = true
      return { exitCode: 0, output: command.startsWith('d=') ? pollOutput(cancelled ? 143 : null, 0, '') : '' }
    }
    expect((await runDetached(run, 'sleep 600', { id: 'job-14', timeoutMs: 60_000, pollMs: 1, signal: controller.signal })).exitCode).toBe(143)
    expect(cancelled).toBe(true)
  })

  it.each([
    ['sem confirmação do host, fecha o job mesmo sem ele ter começado', { exitCode: null, output: '' }, true],
    ['já confirmado, só encerra o processo', { exitCode: 0, output: 'started' }, false],
  ] as const)('cancelamento de um job %s', async (_name, started, closeUnstarted) => {
    const controller = new AbortController()
    const calls: string[] = []
    const run: HostRunner = async (command) => {
      calls.push(command)
      if (command.includes('base64 -d >')) {
        controller.abort()
        return started
      }
      return { exitCode: 0, output: command.startsWith('d=') ? pollOutput(143, 0, '') : '' }
    }
    await runDetached(run, 'sleep 600', { id: 'job-18', timeoutMs: 60_000, pollMs: 1, signal: controller.signal, keep: true })
    expect(calls[1]).toBe(detachedCancelCommand('job-18', { closeUnstarted }))
  })

  it('confirma o job assim que o host responde ao início; sem confirmação, o fim é desconhecido', async () => {
    const host = fakeHost({ output: Buffer.from('ok\n'), exitAfterPolls: 2 })
    const onFollowing = vi.fn()
    await runDetached(host.run, 'x', { id: 'job-15', timeoutMs: 60_000, pollMs: 1, onFollowing })
    expect(onFollowing).toHaveBeenCalledTimes(1)
    const silent = vi.fn()
    expect(await runDetached(async () => ({ exitCode: null, output: '' }), 'x', { id: 'job-16', timeoutMs: 60_000, pollMs: 1, onFollowing: silent })).toMatchObject({ outcomeUnknown: true })
    expect(silent).not.toHaveBeenCalled()
  })

  it('pasta do job sumiu (host reiniciado): falha sem código', async () => {
    const run: HostRunner = vi.fn(async (command: string) => (command.includes('base64 -d >') ? { exitCode: 0, output: 'started' } : command.startsWith('d=') ? { exitCode: 0, output: 'missing=1\n' } : { exitCode: 0, output: '' }))
    const result = await runDetached(run, 'true', { id: 'job-5', timeoutMs: 60_000, pollMs: 1 })
    expect(result.exitCode).toBeNull()
    expect(result.output).toContain('O comando sumiu do host')
  })

  it('não iniciou: devolve a falha do início sem consultar', async () => {
    const run: HostRunner = vi.fn(async () => ({ exitCode: 1, output: 'mkdir: permissão negada' }))
    expect(await runDetached(run, 'true', { id: 'job-6', timeoutMs: 60_000, pollMs: 1 })).toEqual({ exitCode: 1, output: 'mkdir: permissão negada' })
  })

  it.each([
    ['uma chamada anterior pode ter chegado', { maybeStarted: true }, {}],
    ['o canal se perdeu e esta é a repetição', {}, { resent: true }],
  ])('recusa do início quando %s: o fim fica desconhecido', async (_name, options, answer) => {
    const run: HostRunner = async () => ({ exitCode: 1, output: 'lock: permissão negada', ...answer })
    expect(await runDetached(run, 'true', { id: 'job-17', timeoutMs: 60_000, pollMs: 1, ...options })).toEqual({ exitCode: 1, output: 'lock: permissão negada', outcomeUnknown: true })
  })

  it('acompanhamento de um job já iniciado: nunca inicia o comando e mantém a pasta até quem chamou gravar o resultado', async () => {
    const host = fakeHost({ output: Buffer.from('ok\n'), exitAfterPolls: 1, exitCode: 0 })
    const onFollowing = vi.fn()
    // Duas leituras do mesmo job (o app reiniciou depois da primeira, antes de gravar): o resultado continua lá.
    for (let read = 0; read < 2; read++) expect(await runDetached(host.run, 'docker build .', { id: 'job-8', timeoutMs: 60_000, pollMs: 1, follow: true, keep: true, onFollowing })).toEqual({ exitCode: 0, output: 'ok' })
    expect(host.calls.every((command) => command.startsWith('d='))).toBe(true)
    expect(onFollowing).toHaveBeenCalledTimes(2)
  })

  it('avisa logo antes de enviar o comando; se o aviso falhar, nada vai ao host', async () => {
    const host = fakeHost({ output: Buffer.from('ok\n'), exitAfterPolls: 1 })
    const seen: number[] = []
    await runDetached(host.run, 'docker build .', { id: 'job-11', timeoutMs: 60_000, pollMs: 1, beforeStart: async () => void seen.push(host.calls.length) })
    expect(seen).toEqual([0])
    const run = vi.fn<HostRunner>()
    await expect(runDetached(run, 'docker build .', { id: 'job-12', timeoutMs: 60_000, pollMs: 1, beforeStart: async () => Promise.reject(new Error('mongo fora')) })).rejects.toThrow('mongo fora')
    expect(run).not.toHaveBeenCalled()
  })

  it('acompanhamento sem a pasta do job: fim desconhecido, sem iniciar o comando', async () => {
    const run = vi.fn<HostRunner>(async () => ({ exitCode: 0, output: 'missing=1\n' }))
    expect(await runDetached(run, 'docker build .', { id: 'job-9', timeoutMs: 60_000, pollMs: 1, follow: true, keep: true })).toMatchObject({ exitCode: null, outcomeUnknown: true })
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]![0]).toMatch(/^d=/)
  })

  it('host que não responde ao reencontrar o job: desiste logo, sem confirmar o acompanhamento', async () => {
    const run = vi.fn<HostRunner>(async () => {
      throw new Error('fetch failed')
    })
    const onFollowing = vi.fn()
    await expect(runDetached(run, 'x', { id: 'job-10', timeoutMs: 60_000, pollMs: 1, follow: true, keep: true, onFollowing })).rejects.toThrow('fetch failed')
    expect(run).toHaveBeenCalledTimes(3)
    expect(onFollowing).not.toHaveBeenCalled()
  })
})

describe('início idempotente num shell de verdade', () => {
  const exec = promisify(execFile)
  let home = ''
  const job = () => join(home, '.cache/opex/jobs/job-1')
  const sh = (command: string) => exec('bash', ['-c', command], { env: { ...process.env, HOME: home } })
  const start = () => exec('bash', ['-c', detachedStartCommand('job-1', `echo rodou >> "${home}/runs"`, 30)], { env: { ...process.env, HOME: home } })
  const runs = () => (existsSync(join(home, 'runs')) ? readFileSync(join(home, 'runs'), 'utf8').trim().split('\n').length : 0)
  const finished = () => vi.waitFor(() => expect(existsSync(join(job(), 'exit'))).toBe(true), { timeout: 4_000 })

  beforeEach(() => void (home = mkdtempSync(join(tmpdir(), 'opex-job-'))))
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  it('inícios simultâneos e repetidos depois do fim rodam o comando uma vez só', async () => {
    const answers = await Promise.all(Array.from({ length: 6 }, start))
    expect(answers.every(({ stdout }) => stdout.trim() === 'started')).toBe(true)
    await finished()
    expect((await start()).stdout.trim()).toBe('started')
    expect(runs()).toBe(1)
  })

  it('espera outro início do mesmo job em andamento e não roda o comando de novo', async () => {
    mkdirSync(job(), { recursive: true })
    // O outro início segura a trava e só depois grava o pid.
    const other = exec('bash', ['-c', `exec 9> "${job()}/lock"; flock 9; touch "${home}/locked"; sleep 0.6; echo 1 > "${job()}/pid"`])
    await vi.waitFor(() => expect(existsSync(join(home, 'locked'))).toBe(true), { timeout: 4_000 })
    expect((await start()).stdout.trim()).toBe('started')
    await other
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(runs()).toBe(0)
  })

  it('pasta criada sem o processo (a chamada morreu no meio): inicia agora', async () => {
    mkdirSync(job(), { recursive: true })
    await start()
    await finished()
    expect(runs()).toBe(1)
  })

  it('envio atrasado depois do fim e da limpeza não roda o comando de novo nem recria a pasta', async () => {
    await start()
    await finished()
    await sh(detachedReleaseCommand('job-1'))
    expect(existsSync(job())).toBe(false)
    expect((await start()).stdout.trim()).toBe('started')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(runs()).toBe(1)
    expect(existsSync(job())).toBe(false)
  })

  it('limpeza repetida do mesmo job: confirma de novo, sem deixar pasta', async () => {
    await start()
    await finished()
    for (let i = 0; i < 2; i++) {
      // `sh` rejeita com qualquer código diferente de 0.
      await expect(sh(detachedReleaseCommand('job-1'))).resolves.toBeDefined()
      expect(existsSync(job())).toBe(false)
    }
  })

  it('limpeza que não conseguiu apagar a pasta não se diz feita', async () => {
    await start()
    await finished()
    await expect(sh(`rm() { return 1; }; ${detachedReleaseCommand('job-1')}`)).rejects.toThrow()
    expect(existsSync(job())).toBe(true)
  })

  it('cancelamento de um job sem confirmação do host: o envio que chega depois dele não roda', async () => {
    await sh(detachedCancelCommand('job-1', { closeUnstarted: true }))
    expect(parseDetachedPoll((await sh(detachedPollCommand('job-1', 0))).stdout).exitCode).toBe(143)
    expect((await start()).stdout.trim()).toBe('started')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(runs()).toBe(0)
  })

  it('job cancelado antes de começar não é iniciado por um envio atrasado', async () => {
    mkdirSync(job(), { recursive: true })
    writeFileSync(join(job(), 'exit'), '143\n')
    expect((await start()).stdout.trim()).toBe('started')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(runs()).toBe(0)
  })
})
