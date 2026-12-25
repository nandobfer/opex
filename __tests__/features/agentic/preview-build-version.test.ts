import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runPreviewBuild } from '@/features/agentic/server/preview-build'
import { readRevision } from '@/features/delivery-guide/server/revision'
import { runDetached } from '@/features/local-docker/server/detached'
import type { HostResult, HostRunner } from '@/features/local-docker/server/shell'
import { localShellClient } from '../../helpers/host-shell'

/** Versão do código que o job do build registra (OPE-285), com o git e o job desacoplado de verdade no lugar do host. */

let root: string
let worktree: string
let bin: string

const git = (...args: string[]) => {
  const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: worktree, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(run.stderr)
}
const write = (content: string) => writeFileSync(join(worktree, 'app.txt'), content)
const fingerprint = async () => (await readRevision(localShellClient(), { directory: worktree, worktree, baseRef: 'main' })).fingerprint

/** Um shell do host: HOME próprio (pasta dos jobs) e `bin` na frente do PATH (git trocado). */
const short: HostRunner = (command) =>
  new Promise<HostResult>((resolve) => {
    const child = spawn('bash', ['-c', command], { env: { ...process.env, HOME: root, PATH: `${bin}:${process.env.PATH}` } })
    let output = ''
    child.stdout.on('data', (data: Buffer) => (output += data.toString()))
    child.on('close', (exitCode) => resolve({ exitCode, output: output.trim() }))
  })
const host: HostRunner = (command, timeoutMs = 30_000, options = {}) => (options.detached ? runDetached(short, command, { ...options, id: options.jobId, timeoutMs, pollMs: 20 }) : short(command))
const build = (run: string, patch: Partial<Parameters<typeof runPreviewBuild>[0]> = {}) =>
  runPreviewBuild({ run, version: { worktree, baseRef: 'main' }, jobId: 'build-1', timeoutMs: 30_000, signal: new AbortController().signal, onOutput: vi.fn(), ...patch }, host)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'opex build-'))
  worktree = join(root, "work tree's")
  bin = join(root, 'bin')
  for (const directory of [worktree, bin]) mkdirSync(directory)
  git('init', '-q', '-b', 'main')
  write('base\n')
  git('add', '-A')
  git('commit', '-qm', 'base')
  git('checkout', '-qb', 'feat')
  write('v1\n')
})
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

describe('versão registrada pelo job do build', () => {
  it('devolve a versão do código usado e mantém a saída do comando', async () => {
    const result = await build('sleep 0.5; printf "Container app Started"')
    expect(result).toMatchObject({ exitCode: 0, fingerprint: await fingerprint() })
    expect(result.tail).toMatch(/^Container app Started\n/)
  })

  it('leitura do git travada: o comando começa e termina sem esperar por ela', async () => {
    writeFileSync(join(bin, 'git'), '#!/bin/sh\nexec sleep 60\n')
    chmodSync(join(bin, 'git'), 0o755)
    const started = Date.now()
    const result = await build(`touch '${root}/comecou'; echo pronto`)
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(existsSync(join(root, 'comecou'))).toBe(true)
    expect(result).toEqual({ exitCode: 0, tail: 'pronto' })
  })

  it('app cai entre a reserva e o envio e o código muda: vale o código da primeira execução', async () => {
    const reserved = await fingerprint()
    write('v2\n')
    const result = await build('sleep 0.5', { maybeStarted: true })
    expect(result.fingerprint).toBe(await fingerprint())
    expect(result.fingerprint).not.toBe(reserved)
  })

  it('envio repetido ou retomada depois de o código mudar: continua a versão que o job usou', async () => {
    const used = await fingerprint()
    expect((await build('sleep 0.5')).fingerprint).toBe(used)
    write('v2\n')
    expect((await build('sleep 0.5', { maybeStarted: true })).fingerprint).toBe(used)
    expect((await build('sleep 0.5', { follow: true })).fingerprint).toBe(used)
  })

  it('código que muda durante o comando: não afirma versão nenhuma', async () => {
    const result = await build(`sleep 0.5; echo v2 > "${join(worktree, 'app.txt')}"`)
    expect(result).toEqual({ exitCode: 0, tail: '' })
  })

  it('comando que falha mantém o código de saída e não traz versão', async () => {
    expect(await build('sleep 0.5; echo erro; exit 7')).toEqual({ exitCode: 7, tail: 'erro' })
  })
})
