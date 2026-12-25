import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { releasePreviewBuild, runPreviewBuild } from '@/features/agentic/server/preview-build'
import { readBuiltVersion } from '@/features/agentic/server/preview-version'
import { readRevision } from '@/features/delivery-guide/server/revision'
import { runDetached } from '@/features/local-docker/server/detached'
import type { HostResult, HostRunner } from '@/features/local-docker/server/shell'
import { localShellClient } from '../../helpers/host-shell'

vi.unmock('@/features/agentic/server/preview-version')
vi.mock('@/lib/logger', () => ({ loggerFor: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))

/** Versão do código que o build da prévia usou (OPE-285), com o git, as datas dos arquivos e o job desacoplado de verdade no lugar do host. */

let root: string
let worktree: string
let bin: string

const git = (...args: string[]) => {
  const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: worktree, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(run.stderr)
}
const write = (content: string, file = 'app.txt') => writeFileSync(join(worktree, file), content)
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
  runPreviewBuild({ run, jobId: 'build-1', timeoutMs: 30_000, signal: new AbortController().signal, onOutput: vi.fn(), ...patch }, host)
const version = (signal?: AbortSignal) => readBuiltVersion({ worktree, baseRef: 'main' }, { jobId: 'build-1' }, signal, host)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'opex build-'))
  worktree = join(root, "work tree's")
  bin = join(root, 'bin')
  mkdirSync(bin)
  // Como na mesa: o repositório fica fora, e o `.git` do worktree é só um arquivo que aponta para ele.
  const repo = join(root, 'repo')
  spawnSync('git', ['init', '-q', '-b', 'semente', repo])
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'semente'], { cwd: repo })
  spawnSync('git', ['worktree', 'add', '-q', '-b', 'main', worktree], { cwd: repo })
  for (const directory of ['pasta', 'cache']) mkdirSync(join(worktree, directory))
  write('cache/\nvendor/\n', '.gitignore')
  write('fixo\n', 'pasta/fixo.txt')
  write('base\n')
  git('add', '-A')
  git('commit', '-qm', 'base')
  git('checkout', '-qb', 'feat')
  write('v1\n')
})
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

describe('versão do código que o build usou', () => {
  it('código parado desde o início do job: devolve a versão, e o comando roda sem nada a mais', async () => {
    const result = await build(`cat "${worktree}/app.txt"`)
    expect(result).toEqual({ exitCode: 0, tail: 'v1' })
    expect(await version()).toBe(await fingerprint())
  })

  it('comando que termina perto do limite com a leitura travada: o build continua um sucesso, só sem versão', async () => {
    writeFileSync(join(bin, 'git'), '#!/bin/sh\nexec sleep 3\n')
    chmodSync(join(bin, 'git'), 0o755)
    const result = await build('sleep 1.5; echo no ar', { timeoutMs: 2_000 })
    expect(result).toEqual({ exitCode: 0, tail: 'no ar' })
    const started = Date.now()
    expect(await version(AbortSignal.timeout(700))).toBeNull()
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(result.exitCode).toBe(0)
  })

  it('o Docker leu V1 e o código virou V2 antes da primeira leitura: não afirma V2', async () => {
    const context = join(root, 'contexto')
    await build(`cp "${worktree}/app.txt" "${context}"; echo v2 > "${worktree}/app.txt"`)
    expect(readFileSync(context, 'utf8')).toBe('v1\n')
    // Duas leituras iguais, ambas depois da mudança, não provam nada.
    expect(await fingerprint()).toBe(await fingerprint())
    expect(await version()).toBeNull()
  })

  it.each([
    ['arquivo novo', () => writeFileSync(join(worktree, 'novo.txt'), 'x')],
    ['arquivo apagado', () => rmSync(join(worktree, 'app.txt'))],
    ['permissão', () => chmodSync(join(worktree, 'app.txt'), 0o755)],
    ['pasta renomeada', () => renameSync(join(worktree, 'pasta'), join(worktree, 'outra'))],
    ['conteúdo com a data antiga de volta', () => {
      write('v2\n')
      utimesSync(join(worktree, 'app.txt'), new Date(0), new Date(0))
    }],
    ['mudou e voltou ao que era', () => {
      write('v2\n')
      write('v1\n')
    }],
  ])('mudança depois do início do job (%s): sem versão', async (_name, change) => {
    await build('true')
    change()
    expect(await version()).toBeNull()
  })

  it('arquivo ignorado pelo git que entra na imagem e é regenerado depois: sem versão, mesmo com o código igual', async () => {
    write('rotas v1\n', 'cache/rotas.json')
    const context = join(root, 'contexto')
    const before = await fingerprint()
    await build(`cp -r "${worktree}" "${context}"`)
    expect(await version()).toBe(before)
    write('rotas v2\n', 'cache/rotas.json')
    expect(readFileSync(join(context, 'cache', 'rotas.json'), 'utf8')).toBe('rotas v1\n')
    // O git não vê diferença: só a data do arquivo denuncia a mudança.
    expect(await fingerprint()).toBe(before)
    expect(await version()).toBeNull()
  })

  it('tag de um checkout aninhado que entra na imagem e muda depois: sem versão, mesmo sem mudar nenhum arquivo dele', async () => {
    const sdk = join(worktree, 'vendor', 'sdk')
    const context = join(root, 'contexto')
    mkdirSync(sdk, { recursive: true })
    const inSdk = (cwd: string, ...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).stdout.trim()
    inSdk(sdk, 'init', '-q')
    writeFileSync(join(sdk, 'sdk.js'), 'x')
    inSdk(sdk, 'add', '-A')
    inSdk(sdk, 'commit', '-qm', 'sdk')
    inSdk(sdk, 'tag', 'v1')
    const before = await fingerprint()
    await build(`cp -r "${worktree}" "${context}"`)
    // Com o checkout parado, a prova vale: a leitura não mexe nele.
    expect(await version()).toBe(before)
    expect(await version()).toBe(before)
    inSdk(sdk, 'tag', 'v2')
    expect(inSdk(join(context, 'vendor', 'sdk'), 'tag')).toBe('v1')
    expect(inSdk(sdk, 'status', '--porcelain')).toBe('')
    expect(await fingerprint()).toBe(before)
    expect(await version()).toBeNull()
  })

  it('pasta que não dá para ler: não passa por "nada mudou"', async () => {
    write('rotas v1\n', 'cache/rotas.json')
    await build('true')
    // O `find` de verdade, com o erro de quem não consegue entrar numa pasta.
    writeFileSync(join(bin, 'find'), '#!/bin/sh\ncase "$1" in .) echo "Permission denied" >&2; exit 1;; esac\nexec /usr/bin/find "$@"\n')
    chmodSync(join(bin, 'find'), 0o755)
    expect(await version()).toBeNull()
  })

  it('app cai entre a reserva e o envio e o código muda: vale o código da primeira execução', async () => {
    const reserved = await fingerprint()
    write('v2\n')
    await build('true', { maybeStarted: true })
    expect(await version()).toBe(await fingerprint())
    expect(await version()).not.toBe(reserved)
  })

  it('retomada do mesmo job: mantém a prova com o código parado e a perde se ele mudou', async () => {
    await build('true')
    await build('true', { maybeStarted: true })
    await build('true', { follow: true })
    expect(await version()).toBe(await fingerprint())
    write('v2\n')
    await build('true', { maybeStarted: true })
    expect(await version()).toBeNull()
  })

  it('job já descartado do host: sem a data do início, sem versão', async () => {
    await build('true')
    await releasePreviewBuild('build-1', host)
    expect(await version()).toBeNull()
  })

  it('GitHub Action: vale o commit publicado, mesmo com o worktree já em outra versão', async () => {
    git('add', '-A')
    git('commit', '-qm', 'v1')
    const published = await fingerprint()
    const sha = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).stdout.trim()
    // Depois da publicação, a base andou e entrou na branch.
    git('checkout', '-q', 'main')
    write('base nova\n', 'pasta/fixo.txt')
    git('commit', '-qam', 'base andou')
    git('checkout', '-q', 'feat')
    git('merge', '-q', '--no-edit', 'main')
    write('v2\n')
    expect(await readBuiltVersion({ worktree, baseRef: 'main' }, { sha }, undefined, host)).toBe(published)
    expect(published).not.toBe(await fingerprint())
    expect(await readBuiltVersion({ worktree, baseRef: 'main' }, { sha: 'f'.repeat(40) }, undefined, host)).toBeNull()
    expect(await readBuiltVersion({ worktree, baseRef: 'main' }, { sha: null }, undefined, host)).toBeNull()
  })
})
