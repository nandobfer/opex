import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Repositório do plugin remontado das versões guardadas (OPE-285), com o git e os arquivos de verdade. */

const service = vi.hoisted(() => ({ versionFiles: vi.fn(), findPlugin: vi.fn() }))
vi.mock('@/lib/db', () => ({ dbConnect: async () => undefined }))
vi.mock('@/lib/logger', () => ({ loggerFor: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local' }) }))
vi.mock('@/lib/db/models/Agentic', () => ({ AgenticWorkbench: { updateOne: async () => undefined } }))
vi.mock('@/lib/db/models/Orcamento', () => ({ OrcamentoClient: {} }))
vi.mock('@/lib/db/models/Plugin', () => ({ Plugin: {} }))
vi.mock('@/features/opencode-resources/server/host', () => ({
  openHost: async () => ({
    run: async (command: string) => {
      const run = spawnSync('bash', ['-c', command], { encoding: 'utf8' })
      return { exitCode: run.status, output: `${run.stdout}${run.stderr}` }
    },
    readText: async (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : null),
    writeText: async (file: string, content: string) => writeFileSync(file, content),
  }),
}))
vi.mock('@/features/plugins/server/service', () => ({ findPlugin: service.findPlugin, pluginVersionFiles: service.versionFiles, publishPreviewVersion: vi.fn(), consolidateVersion: vi.fn(), discardPreview: vi.fn(), createDraftVersion: vi.fn(), createPluginRecord: vi.fn() }))

import { preparePluginImplementation, readPluginWorkspace, removePluginWorkDir, restorePluginRepository } from '@/features/agentic/server/plugin-workflow'
import { gitTree } from '@/features/delivery-guide/server/git-tree'
import { EMPTY_REVISION, readRevision } from '@/features/delivery-guide/server/revision'
import { defaultCentralConfig } from '@/features/agentic/schemas'
import { localShellClient } from '../../helpers/host-shell'

let root: string
const config = () => ({ ...defaultCentralConfig(root), worktreeRoot: root })
const doc = (patch: Record<string, unknown> = {}) => ({ _id: 'wb1', taskCode: 'OPE-9', taskTitle: 'Relógio', plugin: { pluginId: 'relogio', scope: 'owner', clientId: null, baseVersionId: null, draftVersionId: null, workDir: null, ...patch } }) as never
const revision = (directory: string) => readRevision(localShellClient(), { directory, worktree: directory, baseRef: 'origin/opex-base', plainFiles: true })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'opex plugin-'))
  service.findPlugin.mockResolvedValue({ pluginId: 'relogio', name: 'Relógio', scope: 'owner', clientId: null, stableVersionId: null })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('repositório do plugin depois da conclusão', () => {
  it.each([
    ['plugin novo (esqueleto do SDK)', null],
    ['plugin com versão base', 'base-1'],
  ])('%s: depois de remover a pasta, a versão guardada dá a mesma impressão digital e a mesma árvore', async (_case, baseVersionId) => {
    const stored: Record<string, { path: string; content: string }[]> = { 'base-1': [{ path: 'plugin.json', content: '{}' }, { path: 'src/antigo.ts', content: 'export const a = 1\n' }] }
    service.versionFiles.mockImplementation(async (_plugin: string, version: string) => stored[version])
    const { workDir, baseFiles } = await preparePluginImplementation(doc({ baseVersionId }), config())
    expect(Boolean(baseFiles)).toBe(!baseVersionId)
    // Arquivo novo, alterado e, com base própria, um excluído.
    mkdirSync(join(workDir, 'src/novo'), { recursive: true })
    writeFileSync(join(workDir, 'src/novo/tela.tsx'), 'export const tela = "Olá"\n')
    writeFileSync(join(workDir, 'plugin.json'), '{"name":"Outro"}')
    if (baseVersionId) rmSync(join(workDir, 'src/antigo.ts'))
    // Executável: a versão guardada só tem caminho e conteúdo, e o guia compara pela mesma regra.
    writeFileSync(join(workDir, 'gerar.sh'), '#!/bin/sh\n')
    chmodSync(join(workDir, 'gerar.sh'), 0o755)
    const original = await revision(workDir)
    stored['draft-1'] = await readPluginWorkspace(workDir)
    // A árvore calculada das fontes gravadas é a do git: identifica a prévia sem ler o host.
    expect(gitTree(stored['draft-1'])).toBe(original.tree)
    await removePluginWorkDir(workDir)
    expect(existsSync(workDir)).toBe(false)

    const restored = await restorePluginRepository(doc({ baseVersionId, baseFiles, draftVersionId: 'draft-1', workDir }), config())
    expect(restored).not.toBe(workDir)
    const again = await revision(restored)
    expect(again.tree).toBe(original.tree)
    expect(again.fingerprint).toBe(original.fingerprint)
  })

  it('plugin novo renomeado pela mesa: a renomeação continua nas mudanças depois da conclusão', async () => {
    const stored: Record<string, { path: string; content: string }[]> = {}
    service.versionFiles.mockImplementation(async (_plugin: string, version: string) => stored[version])
    const prepared = await preparePluginImplementation(doc(), config())
    const base = prepared.baseFiles!
    expect(base.some((file) => file.content.includes('Relógio'))).toBe(true)
    for (const file of base) writeFileSync(join(prepared.workDir, file.path), file.content.replaceAll('Relógio', 'Agenda'))
    const original = await revision(prepared.workDir)
    stored['draft-1'] = await readPluginWorkspace(prepared.workDir)
    // A compilação leva o nome novo ao cadastro, e a correção seguinte mantém as fontes de partida.
    // Outra mesa também publicou a primeira estável: a pasta desta continua partindo do esqueleto.
    stored['estavel-1'] = [{ path: 'plugin.json', content: '{}' }]
    service.findPlugin.mockResolvedValue({ pluginId: 'relogio', name: 'Agenda', scope: 'owner', clientId: null, stableVersionId: 'estavel-1' })
    const next = await preparePluginImplementation(doc({ ...prepared, draftVersionId: 'draft-1' }), config())
    expect(next.baseFiles).toEqual(base)
    await removePluginWorkDir(prepared.workDir)

    const again = await revision(await restorePluginRepository(doc({ ...next }), config()))
    expect(again.fingerprint).not.toBe(EMPTY_REVISION)
    expect(again).toEqual(expect.objectContaining({ fingerprint: original.fingerprint, tree: original.tree }))
  })

  it('pasta perdida no meio da mesa: é reexportada das mesmas fontes de partida; rodada nova parte do cadastro de agora', async () => {
    const prepared = await preparePluginImplementation(doc(), config())
    service.findPlugin.mockResolvedValue({ pluginId: 'relogio', name: 'Agenda', scope: 'owner', clientId: null, stableVersionId: null })
    await removePluginWorkDir(prepared.workDir)
    expect((await preparePluginImplementation(doc({ ...prepared }), config())).baseFiles).toEqual(prepared.baseFiles)
    const manifest = () => readFileSync(join(prepared.workDir, 'plugin.json'), 'utf8')
    expect(manifest()).toContain('Relógio')
    await preparePluginImplementation(doc({ ...prepared, workDir: null }), config())
    expect(manifest()).toContain('Agenda')
  })

  it('sem as fontes de partida guardadas, recusa em vez de comparar com o cadastro de agora', async () => {
    service.versionFiles.mockResolvedValue([{ path: 'plugin.json', content: '{}' }])
    await expect(restorePluginRepository(doc({ draftVersionId: 'draft-1' }), config())).rejects.toThrow(/fontes de partida/)
  })

  it('falha no meio não deixa pasta, e as esquecidas há mais de uma hora saem na próxima', async () => {
    const base = [{ path: 'plugin.json', content: '{}' }]
    const workDir = join(root, 'plugins/ope-9')
    const old = `${workDir}-guia-velha`
    const recent = `${workDir}-guia-recente`
    for (const directory of [old, recent]) mkdirSync(directory, { recursive: true })
    const past = new Date(Date.now() - 2 * 60 * 60_000)
    utimesSync(old, past, past)
    // Lista vazia: o `mkdir` da segunda gravação falha.
    service.versionFiles.mockImplementation(async (_plugin: string, version: string) => (version === 'base-1' ? base : []))
    await expect(restorePluginRepository(doc({ baseVersionId: 'base-1', draftVersionId: 'draft-1', workDir }), config())).rejects.toThrow(/pasta de trabalho/)
    expect(readdirSync(dirname(workDir))).toEqual(['ope-9-guia-recente'])
  })
})

describe('árvore do git sem repositório', () => {
  it('é a mesma do git com pastas aninhadas, acentos e nomes que mudam a ordem', async () => {
    const files = ['a.ts', 'a/b.ts', 'a-b/c.ts', 'a0.ts', 'ação/é.ts', 'src/x/y/z.tsx', 'Z.md'].map((path) => ({ path, content: `// ${path} ção\r\n` }))
    for (const file of files) {
      mkdirSync(dirname(join(root, file.path)), { recursive: true })
      writeFileSync(join(root, file.path), file.content)
    }
    const git = spawnSync('bash', ['-c', 'git init -q . && git -c core.autocrlf=false add -A && git write-tree'], { cwd: root, encoding: 'utf8' })
    expect(gitTree(files)).toBe(git.stdout.trim())
  })
})
