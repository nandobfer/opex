import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkItems, controlNeedle } from '@/features/delivery-guide/server/check'
import { EMPTY_REVISION, parseRevision, readRevision } from '@/features/delivery-guide/server/revision'
import { PREVIEW_BACKUP_FILE } from '@/features/agentic/preview-backup'
import type { RawGuideItem } from '@/features/delivery-guide/schemas'
import { localShellClient } from '../../helpers/host-shell'

/** Versão do código e conferência do guia com o git de verdade, num repositório temporário. */

let root: string
const client = localShellClient()
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null' }
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const write = (path: string, content: string | Buffer) => {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), content)
}
const read = () => readRevision(client, { directory: root, worktree: root, baseRef: 'main' })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'opex guia-'))
  git('init', '-q', '-b', 'main')
  write('src/app/tarefas/page.tsx', 'export default function Page() {\n  return <button>Nova tarefa</button>\n}\n')
  write('outro.txt', 'um\n')
  git('add', '-A')
  git('commit', '-qm', 'base')
  git('checkout', '-qb', 'feat')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('versão do código', () => {
  it('sem mudanças é a versão vazia', async () => {
    expect((await read()).fingerprint).toBe(EMPTY_REVISION)
  })

  it('não muda com o commit nem com o merge da base, e não toca no worktree', async () => {
    write('src/novo.tsx', 'export const a = 1\n')
    const status = git('status', '--porcelain')
    const pending = await read()
    expect(git('status', '--porcelain')).toBe(status)
    git('add', '-A')
    git('commit', '-qm', 'feat')
    const committed = await read()
    expect(committed.fingerprint).toBe(pending.fingerprint)
    expect(committed.tree).toBe(pending.tree)
    git('checkout', '-q', 'main')
    write('outro.txt', 'dois\n')
    git('commit', '-qam', 'main andou')
    git('checkout', '-q', 'feat')
    git('merge', '-q', '--no-edit', 'main')
    const merged = await read()
    expect(merged.fingerprint).toBe(pending.fingerprint)
    expect(merged.base).not.toBe(pending.base)
  })

  it('muda com texto, indentação, binário, arquivo vazio, permissão e remoção', async () => {
    const seen = new Set<string>()
    const step = async (change: () => void) => {
      change()
      seen.add((await read()).fingerprint)
    }
    await step(() => write('src/a.ts', 'if (a) {\n  b()\n}\n'))
    await step(() => write('src/a.ts', 'if (a) {\n    b()\n}\n'))
    await step(() => write('img.bin', Buffer.from([0, 1, 2, 3])))
    await step(() => write('img.bin', Buffer.from([0, 1, 2, 4])))
    await step(() => write('vazio.txt', ''))
    await step(() => chmodSync(join(root, 'outro.txt'), 0o755))
    await step(() => rmSync(join(root, 'outro.txt')))
    expect(seen.size).toBe(7)
  })

  it('ignora o backup da prévia e recusa diretório sem repositório', async () => {
    write(`bk/${PREVIEW_BACKUP_FILE}`, 'dump')
    expect((await read()).fingerprint).toBe(EMPTY_REVISION)
    expect(existsSync(join(root, 'bk', PREVIEW_BACKUP_FILE))).toBe(true)
    await expect(readRevision(client, { directory: root, worktree: join(root, 'nao-existe'), baseRef: 'main' })).rejects.toThrow('Não foi possível identificar')
    expect(parseRevision('erro qualquer')).toBeNull()
  })
})

describe('conferência do guia no código congelado', () => {
  const item = (patch: Partial<RawGuideItem> = {}): RawGuideItem => ({ title: 'T', where: 'W', requirements: [], steps: ['S'], expected: 'E', controls: [], route: null, ...patch })
  const check = async (items: RawGuideItem[], plugin = false) => checkItems(client, { directory: root, tree: (await read()).tree, items, plugin })

  it('confirma nome e rota que existem; nome inventado fica marcado e tira o botão', async () => {
    const route = { path: '/tarefas', file: 'src/app/tarefas/page.tsx' }
    const [good, bad] = await check([item({ controls: ['Nova tarefa'], route }), item({ controls: ['Nova tarefa', 'Botão inventado'], route })])
    expect(good).toMatchObject({ previewPath: '/tarefas', unconfirmed: [] })
    expect(bad).toMatchObject({ previewPath: null, unconfirmed: ['Botão inventado'] })
  })

  it('não confirma rota de outra página, com parâmetro, inexistente ou de plugin', async () => {
    write('src/app/tarefas/[id]/page.tsx', 'export default function P() { return null }\n')
    const file = 'src/app/tarefas/page.tsx'
    const paths = await check([
      item({ route: { path: '/outra', file } }),
      item({ route: { path: '/tarefas/1', file: 'src/app/tarefas/[id]/page.tsx' } }),
      item({ route: { path: '/sumiu', file: 'src/app/sumiu/page.tsx' } }),
      item({ route: { path: 'https://x.com/tarefas', file } }),
    ])
    expect(paths.map((entry) => entry.previewPath)).toEqual([null, null, null, null])
    expect((await check([item({ route: { path: '/tarefas', file } })], true))[0]!.previewPath).toBeNull()
  })

  it('outras stacks: o arquivo precisa declarar o caminho exato', async () => {
    write('src/router.ts', 'export const routes = [{ path: "/conta" }]\n')
    const result = await check([item({ route: { path: '/conta', file: 'src/router.ts' } }), item({ route: { path: '/cont', file: 'src/router.ts' } })])
    expect(result.map((entry) => entry.previewPath)).toEqual(['/conta', null])
  })

  it('nome citado só na documentação ou nos testes não conta, e aspas no nome não viram comando', async () => {
    write('docs/a.md', 'Botão Fantasma')
    write('__tests__/a.test.ts', "'Botão Fantasma'")
    const [result] = await check([item({ controls: ['Botão Fantasma', "x'; touch invadido; '"] })])
    expect(result!.unconfirmed).toHaveLength(2)
    expect(existsSync(join(root, 'invadido'))).toBe(false)
    expect(readFileSync(join(root, 'outro.txt'), 'utf8')).toBe('um\n')
  })

  it('tira aspas e contador do nome procurado', () => {
    expect(controlNeedle('“Forks (2)”')).toBe('Forks')
    expect(controlNeedle('Entregue (N)')).toBe('Entregue')
    expect(controlNeedle('X')).toBeNull()
  })
})
