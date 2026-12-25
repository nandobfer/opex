import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkItems, controlNeedle, rejectedStillCited } from '@/features/delivery-guide/server/check'
import { EMPTY_REVISION, isRecoverablePr, parseRevision, readPublishedRevision, readRevision } from '@/features/delivery-guide/server/revision'
import { PREVIEW_BACKUP_FILE } from '@/features/agentic/preview-backup'
import { isAllowedGuideCommand } from '@/features/delivery-guide/permission-policy'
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

  it('vê a mudança de mesmo tamanho feita no instante do último git add', async () => {
    // Sem a data de mudança, tamanho e data iguais só se distinguem pela data do índice.
    git('config', 'core.trustctime', 'false')
    const instant = new Date(Math.floor(Date.now() / 1000) * 1000 - 3_600_000)
    const touch = (path: string) => utimesSync(join(root, path), instant, instant)
    write('outro.txt', 'v1\n')
    touch('outro.txt')
    git('add', '-A')
    const before = await read()
    write('outro.txt', 'v2\n')
    touch('outro.txt')
    touch('.git/index')
    const after = await read()
    expect(after.fingerprint).not.toBe(before.fingerprint)
    expect(git('show', `${after.tree}:outro.txt`)).toBe('v2')
  })

  it('ignora o backup da prévia e recusa diretório sem repositório', async () => {
    write(`bk/${PREVIEW_BACKUP_FILE}`, 'dump')
    expect((await read()).fingerprint).toBe(EMPTY_REVISION)
    expect(existsSync(join(root, 'bk', PREVIEW_BACKUP_FILE))).toBe(true)
    await expect(readRevision(client, { directory: root, worktree: join(root, 'nao-existe'), baseRef: 'main' })).rejects.toThrow('Não foi possível identificar')
    expect(parseRevision('erro qualquer')).toBeNull()
  })
})

describe('versão a partir do PR publicado', () => {
  let remote: string
  const published = (pr: { state: 'open' | 'merged'; mergeCommitSha?: string | null }) => readPublishedRevision(client, { directory: root, baseRef: 'origin/main', pr: { number: 7, mergeCommitSha: null, ...pr } })
  /** Publica a branch como o PR 7 num remoto e devolve a versão lida do worktree. */
  const publish = async () => {
    remote = mkdtempSync(join(tmpdir(), 'opex remoto-'))
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
    git('remote', 'add', 'origin', remote)
    git('push', '-q', 'origin', 'main')
    write('src/novo.tsx', 'export const a = 1\n')
    const revision = await read()
    git('add', '-A')
    git('commit', '-qm', 'feat')
    git('push', '-q', 'origin', 'feat:refs/pull/7/head')
    git('checkout', '-q', 'main')
    return revision
  }
  afterEach(() => rmSync(remote, { recursive: true, force: true }))

  it.each(['merge', 'squash'])('depois do %s, sem a branch nem a conferência anterior, é a mesma versão', async (mode) => {
    const before = await publish()
    write('outro.txt', 'main andou\n')
    git('commit', '-qam', 'main andou')
    if (mode === 'merge') git('merge', '-q', '--no-ff', '--no-edit', 'feat')
    else {
      git('merge', '-q', '--squash', 'feat')
      git('commit', '-qm', 'squash')
    }
    const mergeCommitSha = git('rev-parse', 'HEAD')
    git('push', '-q', 'origin', 'main')
    git('reset', '-q', '--hard', before.base)
    git('update-ref', '-d', 'refs/remotes/origin/main')
    git('branch', '-qD', 'feat')
    git('reflog', 'expire', '--expire=now', '--all')
    git('gc', '-q', '--prune=now')
    const refs = git('for-each-ref')
    expect(await published({ state: 'merged', mergeCommitSha })).toEqual(before)
    expect(git('for-each-ref')).toBe(refs)
    expect(git('status', '--porcelain')).toBe('')
  })

  it('com o PR ainda aberto usa a base local; PR já contido nela é erro, não "nenhuma mudança"', async () => {
    const before = await publish()
    expect(await published({ state: 'open' })).toEqual(before)
    git('update-ref', 'refs/remotes/origin/main', 'feat')
    await expect(published({ state: 'open' })).rejects.toThrow('Não foi possível identificar')
  })

  it('PR mergeado sem o commit do merge não serve de referência', () => {
    expect(isRecoverablePr({ number: 7, state: 'merged', mergeCommitSha: null })).toBe(false)
    expect(isRecoverablePr({ number: 7, state: 'merged', mergeCommitSha: "x'; rm -rf" })).toBe(false)
    expect(isRecoverablePr({ number: 7, state: 'open', mergeCommitSha: null })).toBe(true)
    expect(isRecoverablePr(null)).toBe(false)
  })
})

describe('leitura presa à versão', () => {
  it('as consultas liberadas leem a árvore congelada, não o checkout', async () => {
    write('src/a.ts', 'versao congelada\n')
    const { tree, base } = await read()
    write('src/a.ts', 'versao de outra mesa\n')
    write('src/b.ts', 'versao de outra mesa\n')
    for (const command of [`git grep -n 'versao' ${tree} -- ':(top)src'`, `git grep -n -A 2 -e 'versao' ${tree}`, `git show '${tree}:src/a.ts'`, `git diff -U3 ${base} ${tree} -- 'src/a.ts' 'src/b.ts'`]) {
      expect(isAllowedGuideCommand(command, { tree, base })).toBe(true)
      const output = execFileSync('bash', ['-c', command], { cwd: root, encoding: 'utf8' })
      expect(output).toContain('versao congelada')
      expect(output).not.toContain('outra mesa')
    }
  })
})

describe('conferência do guia no código congelado', () => {
  const item = (patch: Partial<RawGuideItem> = {}): RawGuideItem => ({ title: 'T', where: 'W', requirements: [], steps: ['S'], expected: 'E', controls: [], route: null, closeIcon: null, ...patch })
  const check = async (items: RawGuideItem[], plugin = false) => checkItems(client, { directory: root, tree: (await read()).tree, items, plugin })
  const paths = async (items: RawGuideItem[], plugin = false) => (await check(items, plugin)).map((entry) => entry.item.previewPath)

  it('confirma nome e rota que existem; nome inventado é apontado e tira o botão', async () => {
    const route = { path: '/tarefas', file: 'src/app/tarefas/page.tsx' }
    const [good, bad] = await check([item({ controls: ['Nova tarefa'], route }), item({ controls: ['Nova tarefa', 'Botão inventado'], route })])
    expect(good).toMatchObject({ item: { previewPath: '/tarefas' }, unconfirmed: [] })
    expect(bad).toMatchObject({ item: { previewPath: null }, unconfirmed: ['Botão inventado'] })
  })

  describe('X de fechar', () => {
    const link = (file: string, component: string) => ({ file, component })
    const mobileBar = link('src/mesa/MobileBar.tsx', 'MobileBar')
    const actions = link('src/mesa/ActionSheet.tsx', 'ActionSheet')
    const shared = link('src/components/ui/sheet.tsx', 'SheetContent')
    const dialog = link('src/mesa/StageDialog.tsx', 'StageDialog')
    const panel = 'src/chat/SessionsPanel.tsx'
    const sheet = [mobileBar, actions, shared]
    const bars = 'src/mesa/Bars.tsx'
    const via = (component: string) => [link(bars, component), actions, shared]
    const token = [link('src/mesa/TokenDialog.tsx', 'TokenDialog'), shared]

    beforeEach(() => {
      write(shared.file, 'import { X } from "lucide-react"\nconst SheetContent = forwardRef(({ children }, ref) => (\n  <Primitive.Close className="absolute">\n    <X className="h-4" />\n    <span>Close</span>\n  </Primitive.Close>\n))\nconst SheetTitle = () => <h2 />\nexport { SheetContent, SheetTitle }\n')
      write(actions.file, 'import { Sheet, SheetContent } from "@/components/ui/sheet"\n/** Folha com <SheetTitle>. */\nexport function ActionSheet({\n  children,\n}: Props) {\n  return <Sheet><SheetContent className="p-4"><SheetTitle>{title}</SheetTitle>{children}</SheetContent></Sheet>\n}\n\nexport function ActionSheetSection() {\n  /* Fica dentro de <SheetContent>. */\n  return <section />\n}\n\nexport function ActionSheetItem() {\n  return <button />\n}\n')
      write(mobileBar.file, 'import { ActionSheet, ActionSheetItem, ActionSheetSection } from "./ActionSheet"\nexport function MobileBar() {\n  return <main><h1>Mesa</h1><ActionSheet open={open} onOpenChange={() => close()} title="Mais ações" /><Outro title="Avisos" /></main>\n}\n\nexport function Items() {\n  return <><ActionSheetItem title="Item" /><ActionSheetSection title="Seção" /></>\n}\n')
      write(panel, 'import { X } from "lucide-react"\nimport { SheetContent } from "@/outra/sheet"\nexport function SessionsPanel({ onClose }) {\n  return <aside><h2 className="Painel"><Icone /> Sessões</h2><SessionRow /><button aria-label="Fechar sessões" onClick={onClose}><X /></button></aside>\n}\n\nfunction SessionRow() {\n  return <form><h3>Linha</h3><button aria-label="Salvar título"><Check /></button></form>\n}\n\nfunction Search({ onClose }) {\n' + '  // busca\n'.repeat(40) + '  return <div><h3>Busca</h3><button aria-label="Limpar busca"><X /></button></div>\n}\n\nfunction Other() {\n  return <SheetContent title="Outra" />\n}\n\nfunction Filters() {\n  return <div><h3>Filtros</h3><FilterChip title="Filtro ativo" /></div>\n}\n\nfunction FilterChip() {\n  return <button aria-label="Fechar filtro"><X /></button>\n}\n')
      write(dialog.file, 'import { SheetContent } from "@/components/ui/sheet"\nexport function StageDialog() {\n  return <><h2>Etapas</h2><Sheet><SheetContent><SheetTitle>Mudar etapa</SheetTitle></SheetContent></Sheet></>\n}\n\nexport function Titled() {\n  return <SheetContent title="Direto" />\n}\n')
      write(bars, 'import { ActionSheet } from "./ActionSheet"\nexport function ForkBar() {\n  return <main><Outro title={`Aviso ${n}`} /><ActionSheet open={open} onOpenChange={() => set({ open })} title={`Fork ${fork.number}`} testId="fork" /></main>\n}\n\nexport function PlainBar() {\n  return <main><ActionSheet open={open} /><Outro title={`Fork ${n}`} /></main>\n}\n\nexport function CountBar() {\n  return <ActionSheet title={`Mover ${rawCount ?? 0} tarefas`} />\n}\n\nexport function AccountBar() {\n  return <ActionSheet title={`Conta ${account}`} />\n}\n\nexport function ModeBar() {\n  return <ActionSheet title={`Confira antes de ${edit ? "salvar" : "gerar"}`} />\n}\n\nexport function NumberBar() {\n  return <ActionSheet title={`${item.number}`} />\n}\n\nexport function PagesBar() {\n  return <ActionSheet title={`${page.number} de ${count}`} />\n}\n\nexport function KindBar() {\n  return <ActionSheet title={`${edit ? \"Alterar\" : item.number}`} />\n}\n\nexport function FixedBar() {\n  return <ActionSheet title=\"404\" />\n}\n\nexport function RemoveBar() {\n  return <ActionSheet title={`Excluir ${item.name}?`} />\n}\n\nexport function DataBar() {\n  return <ActionSheet title={`${name}`} />\n}\n\nexport function PairBar() {\n  return <ActionSheet title={`${a} de ${b}`} />\n}\n\nexport function EditBar() {\n  return <ActionSheet title={kind === "Interno" ? `Editar ${item.name}` : "Novo item"} />\n}\n')
      write(token[0]!.file, 'import { SheetContent } from "@/components/ui/sheet"\nexport function TokenDialog() {\n  return <SheetContent>{edit ? <SheetTitle>Editar token {token.prefix}</SheetTitle> : <SheetTitle>{done ? "Pronto" : `Rotacionar ${token.seq + 1}?`}</SheetTitle>}<SheetTitle>{name}</SheetTitle><SheetTitle>Execução {run.seq}</SheetTitle><SheetTitle>Total de {count} itens</SheetTitle><SheetTitle>{kind === "Externo" ? "Fora" : "Dentro"}</SheetTitle></SheetContent>\n}\n')
      write('src/mesa/ActionSheet.test.tsx', 'export function Fake() {\n  return <div><h2>Falso</h2><button aria-label="Fechar"><X /></button></div>\n}\n')
    })

    it.each([
      ['a barra que abre a folha de ações', sheet, 'da folha “Mais ações”', true],
      ['o componente que desenha o próprio X', [link(panel, 'SessionsPanel')], 'do painel “Sessões”', true],
      ['a parte que usa outro componente do mesmo arquivo', [link(panel, 'Filters'), link(panel, 'FilterChip')], 'de “Filtro ativo”', true],
      ['o diálogo com o título dentro dele', [dialog, shared], 'do diálogo “Mudar etapa”', true],
      ['o título passado ao componente compartilhado', [link(dialog.file, 'Titled'), shared], 'da janela “Direto”', true],
      ['a folha com número no título', via('ForkBar'), 'da folha “Fork 2”', true],
      ['a parte fixa do título com número', via('ForkBar'), 'da folha “Fork”', true],
      ['o cabeçalho com número no fim', token, 'do diálogo “Execução 7”', true],
      ['o cabeçalho com número no meio', token, 'do diálogo “Total de 3 itens”', true],
      ['um número escrito no código como título fixo', via('FixedBar'), 'da folha “404”', true],
      ['um título que é só um número', via('NumberBar'), 'da folha “42”', false],
      ['dois números com uma ligação solta', via('PagesBar'), 'da folha “3 de 5”', false],
      ['o texto de uma expressão que também pode ser número', via('KindBar'), 'da folha “Alterar”', true],
      ['o número de uma expressão que também pode ser texto', via('KindBar'), 'da folha “42”', false],
      ['um título com a parte variável vazia', via('RemoveBar'), 'da folha “Excluir ?”', false],
      ['só a ligação entre duas partes variáveis', via('PairBar'), 'da folha “de”', false],
      ['um texto no lugar do número', via('ForkBar'), 'da folha “Fork Configurações”', false],
      ['um número seguido de texto', via('ForkBar'), 'da folha “Fork 2 Configurações”', false],
      ['a parte fixa do título com nome, num dos lados da condição', via('EditBar'), 'da folha “Editar”', true],
      ['um nome que o código não comprova', via('EditBar'), 'da folha “Editar Configurações”', false],
      ['a contagem no meio do título, com valor padrão', via('CountBar'), 'da folha “Mover 3 tarefas”', true],
      ['um nome que só termina como contagem', via('AccountBar'), 'da folha “Conta 3”', false],
      ['um dos textos escritos na expressão', via('ModeBar'), 'da folha “Confira antes de salvar”', true],
      ['um texto fora dos escritos na expressão', via('ModeBar'), 'da folha “Confira antes de apagar”', false],
      ['o título fixo, no outro lado da condição', via('EditBar'), 'da folha “Novo item”', true],
      ['a parte fixa do cabeçalho com valor no fim', token, 'do diálogo “Editar token”', true],
      ['um valor inventado no fim do cabeçalho', token, 'do diálogo “Editar token Configurações”', false],
      ['o texto de uma comparação no cabeçalho', token, 'do diálogo “Externo”', false],
      ['o cabeçalho com número no meio de uma expressão', token, 'do diálogo “Rotacionar 4?”', true],
      ['outro título com número', via('ForkBar'), 'da folha “Garfo 2”', false],
      ['um título que só começa igual à parte fixa', via('ForkBar'), 'da folha “Forks”', false],
      ['o título com número de outro componente da tela', via('ForkBar'), 'da folha “Aviso 2”', false],
      ['um título com texto antes da parte fixa', via('ForkBar'), 'da folha “Novo Fork 2”', false],
      ['um cabeçalho com texto depois da parte fixa', token, 'do diálogo “Rotacionar 4? Não”', false],
      ['a folha sem título, ao lado de outro componente que tem', via('PlainBar'), 'da folha “Fork 2”', false],
      ['um título que vem só dos dados', via('DataBar'), 'da folha “Fork 2”', false],
      ['um título sem palavra fixa que o identifique', via('PairBar'), 'da folha “Linha de edição”', false],
      ['o texto de uma comparação', via('EditBar'), 'da folha “Interno”', false],
      ['um cabeçalho que vem só dos dados', token, 'do diálogo “Linha em edição”', false],
      ['a folha sem quem lhe dá o título', [actions, shared], 'da folha “Mais ações”', false],
      ['um título fora do diálogo', [dialog, shared], 'do diálogo “Etapas”', false],
      ['o título da tela, e não o da folha', sheet, 'da tela “Mesa”', false],
      ['o título de outro componente da tela', sheet, 'da folha “Avisos”', false],
      ['um título que só aparece em classe', [link(panel, 'SessionsPanel')], 'do painel “Painel”', false],
      ['um título que não existe', sheet, 'da folha “Inventada”', false],
      ['a parte seguida, no arquivo, por outra que desenha o X', [link(panel, 'Filters')], 'de “Filtros”', false],
      ['uma parte que importa a folha e não a usa', [link(mobileBar.file, 'Items'), link(actions.file, 'ActionSheetItem'), shared], 'de “Item”', false],
      ['a linha em edição, com o X em outro componente do mesmo arquivo', [link(panel, 'SessionRow')], 'da linha “Linha”', false],
      ['só o componente compartilhado, sem a tela', [shared], 'da folha “Folha”', false],
      ['um X que limpa a busca, com onClose longe dele', [link(panel, 'Search')], 'de “Busca”', false],
      ['um componente de mesmo nome importado de outro lugar', [link(panel, 'Other'), shared], 'de “Outra”', false],
      ['uma parte que só cita a folha em comentário', [link(mobileBar.file, 'Items'), link(actions.file, 'ActionSheetSection'), shared], 'de “Seção”', false],
      ['um elo pulado', [mobileBar, shared], 'da folha “Mais ações”', false],
      ['um componente que não existe', [link(panel, 'Inventado')], 'do painel “Sessões”', false],
      ['um arquivo que não existe', [link('src/nada.tsx', 'Nada')], 'do painel “Sessões”', false],
      ['um arquivo de teste', [link('src/mesa/ActionSheet.test.tsx', 'Fake')], 'de “Falso”', false],
      ['nenhum caminho', null, 'da folha “Mais ações”', false],
    ])('confere %s', async (_case, closeIcon, owner, expected) => {
      const [entry] = await check([item({ controls: ['X'], steps: [`Toque no X ${owner}`], closeIcon })])
      expect(entry).toMatchObject({ closeIcon: expected, unconfirmed: expected ? [] : ['X'] })
    })

    it.each([
      ['Toque no X no canto superior direito da folha “Mais ações” para fechar', true],
      ['Toque no “X” à direita de "Mais ações"', true],
      ['Toque no ícone de fechar da folha “Mais ações”', true],
      ['Toque no X no canto superior direito da linha', false],
      ['Toque no X no canto superior direito', false],
      ['Toque no X da linha “Mais ações”', false],
      ['Toque no X da linha, na folha “Mais ações”', false],
      ['Toque no X da folha “Mais ações”, na linha em edição', false],
      ['Toque no X da folha “Mais ações” e depois no X da linha', false],
      ['Toque no X da folha “Mais ações” e no X de “Avisos”', false],
      ['Toque no X da folha Mais ações', false],
    ])('o texto diz de qual parte é o X: %s', async (step, expected) => {
      const [entry] = await check([item({ steps: [step], closeIcon: sheet })])
      expect(entry!.closeIcon).toBe(expected)
    })
  })

  it('não confirma rota de outra página, com parâmetro, inexistente ou de plugin', async () => {
    write('src/app/tarefas/[id]/page.tsx', 'export default function P() { return null }\n')
    const file = 'src/app/tarefas/page.tsx'
    const found = await paths([
      item({ route: { path: '/outra', file } }),
      item({ route: { path: '/tarefas/1', file: 'src/app/tarefas/[id]/page.tsx' } }),
      item({ route: { path: '/sumiu', file: 'src/app/sumiu/page.tsx' } }),
      item({ route: { path: 'https://x.com/tarefas', file } }),
    ])
    expect(found).toEqual([null, null, null, null])
    expect(await paths([item({ route: { path: '/tarefas', file } })], true)).toEqual([null])
  })

  it('outras stacks: o arquivo precisa declarar o caminho exato', async () => {
    write('src/router.ts', 'export const routes = [{ path: "/conta" }]\n')
    const result = await paths([item({ route: { path: '/conta', file: 'src/router.ts' } }), item({ route: { path: '/cont', file: 'src/router.ts' } })])
    expect(result).toEqual(['/conta', null])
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

describe('nome recusado ainda citado na correção', () => {
  const cited = (step: string | string[], name = 'Salvar alterações', controls: string[] = ['Aplicar'], closeIcon = false) =>
    rejectedStillCited({ where: 'Tela de edição, no topo', requirements: [], steps: [step].flat(), controls }, [], [name], closeIcon).length > 0

  it.each([
    ['Clique em Salvar alterações'],
    ['Clique em salvar alterações'],
    ['Clique no botão salvar alterações'],
    ['Escolha salvar alterações'],
    ['Veja a opção de salvar alterações'],
    ['Confira “salvar alterações” no rodapé'],
    ['Clique em Aplicar e depois em salvar alterações'],
    ['Clique em Aplicar; Salvar alterações fica ao lado'],
    ['Clique em SALVAR ALTERAÇÕES'],
    ['Localize salvar alterações no rodapé e clique nele'],
    ['Encontre salvar alterações no topo'],
    ['Procure por salvar alterações e toque nele'],
    ['Role até salvar alterações'],
    ['Vá para salvar alterações'],
    ['Vá direto para salvar alterações no rodapé'],
    ['Siga até o fim e desça para salvar alterações'],
    ['Vá direto ao salvar alterações'],
    ['Clique em Aplicar e vá direto para salvar alterações'],
    ['Clique em Aplicar, desça para salvar alterações'],
    ['Clique em Aplicar no topo e vá direto para salvar alterações'],
    ['Saia de Aplicar para salvar alterações'],
    ['Clique em Cancelar para salvar alterações'],
    ['Clique em Aplicar para salvar alterações no rodapé e clique nele'],
    ['Para salvar alterações no rodapé, desça e acione-o'],
    ['Você pode salvar alterações no rodapé: use esse botão'],
    ['Clique em Aplicar para salvar alterações no rodapé e clique duas vezes neste botão'],
    ['Para salvar alterações no rodapé, desça até clicá-lo'],
    ['Para salvar alterações no topo, abra esse menu'],
    ['Para salvar alterações, abra-o no topo'],
    ['Para salvar alterações, é preciso selecioná-lo no menu'],
    ['Para salvar alterações, vá ao menu e escolha ele'],
    ['Para salvar alterações, vá ao menu e o selecione'],
    ['Para salvar alterações, localize-o no rodapé'],
    ['Para salvar alterações, clique na opção correspondente no menu de ações'],
    ['Para salvar alterações, sem usar Enter, selecione-o no menu de ações'],
    ['Para salvar alterações, sem usar Enter, vá ao menu de ações'],
    ['Para salvar alterações, não pressione uma vez a tecla Esc'],
    ['Não pressione Escape para salvar alterações; confira se o foco volta ao botão de abertura'],
    ['Não pressione Escape para salvar alterações; confira se o foco volta ao botão Aplicar'],
    ['Preencha o nome e não pressione Enter para salvar alterações'],
    ['Não clique em Aplicar para salvar alterações'],
    ['Não clique em Aplicar para salvar alterações e não pressione Enter'],
    ['Para salvar alterações, não é preciso pressionar Enter: vá ao menu de ações'],
    ['Para salvar alterações, confira o campo Enter no menu de ações'],
    ['Para salvar alterações, pressione Enter e selecione-o no menu de ações'],
    ['Para salvar alterações, sem usar Aplicar, selecione-o no menu de ações'],
    ['Para salvar alterações, em vez de clicar no botão “Aplicar”, vá ao menu de ações'],
    ['Para salvar alterações, vá ao menu de ações e faça isso por lá'],
    ['Para salvar alterações, clique na opção ao lado de Aplicar'],
    ['Para salvar alterações, desça e selecione-o, abaixo do botão Aplicar'],
    ['Clique em Aplicar. Para salvar alterações, vá ao menu de ações'],
    ['Para salvar alterações, selecione-o no menu e depois clique em Aplicar'],
    ['Clique em Aplicar para salvar alterações e use a opção correspondente'],
    ['Clique em Aplicar para salvar alterações e clique no botão no rodapé'],
    ['Você pode salvar alterações pela respectiva opção do menu'],
    ['No rodapé, salvar alterações fica à direita'],
    ['Abra a lista para ver os itens. Localize salvar alterações'],
    ['Clique em Aplicar para “salvar alterações”'],
    ['Clique em Aplicar para Salvar alterações'],
  ])('cita o controle: %s', (step) => expect(cited(step)).toBe(true))

  it.each([
    ['Clique em Aplicar para salvar alterações'],
    ['Clique no botão Aplicar para salvar alterações'],
    ['Mude o nome e clique em Aplicar: isso deve salvar alterações feitas na tela'],
    ['Tente sair sem salvar alterações'],
    ['Para salvar alterações, clique em Aplicar'],
    ['Clique em “Aplicar” no rodapé da tela para salvar alterações'],
    ['Clique em Aplicar para salvar alterações nesta tela'],
    ['Clique em Aplicar para salvar alterações neste campo'],
    ['Clique em Aplicar para salvar alterações nesta aba e confira os valores nela'],
    ['Clique em Aplicar para salvar alterações e revise-as na lista'],
    ['Clique em Aplicar para salvar alterações e escolha neste campo outro valor'],
    ['Clique em Aplicar para salvar alterações e selecione nele outro valor'],
    ['Clique em Aplicar para salvar alterações e selecione-as na lista'],
    ['Clique em Aplicar para salvar alterações e abra os menus'],
    ['Para salvar alterações, localize a opção Aplicar e selecione-a'],
    ['Para salvar alterações, desça até “Aplicar” no rodapé e clique nele'],
    ['Para salvar alterações, faça isso por meio do botão Aplicar'],
    ['Para salvar alterações, pressione Enter'],
    ['Para salvar alterações, pressione Esc'],
    ['Para salvar alterações, pressione Escape'],
    ['Para salvar alterações, aperte a tecla “escape”'],
    ['Para salvar alterações, faça isso com o atalho Ctrl + S'],
    ['Pressione Escape para salvar alterações'],
    ['Para salvar alterações, dê um Enter'],
    ['Para salvar alterações, termine com Enter'],
    ['Para salvar alterações, aperte as teclas Ctrl+S'],
    ['Preencha o nome e não pressione Enter para salvar alterações; clique em Aplicar'],
    ['Não clique em Aplicar para salvar alterações; pressione Enter'],
    ['Preencha sem erro e clique em Aplicar para salvar alterações'],
    ['Para salvar alterações, pressione uma vez a tecla Esc'],
    ['Para salvar alterações, pressione duas vezes Esc'],
    ['Para salvar alterações, pressione, rapidamente, a tecla Esc'],
    ['Para salvar alterações, confira o nome sem pressa e pressione Esc'],
    ['Pressione Escape uma vez para salvar alterações'],
    ['Pressione Enter no teclado para salvar alterações'],
    ['Para salvar alterações sem sair da tela, clique em Aplicar e selecione-o de novo'],
    ['Clique em Aplicar para salvar alterações e clique no botão Voltar'],
    ['Clique em Aplicar para salvar alterações e depois clique em Voltar nesta aba'],
    ['Clique em Aplicar para validar os campos e salvar alterações'],
    ['Feche a tela antes de salvar alterações'],
    ['Ao salvar alterações, a lista atualiza'],
    ['Clique em Aplicar para não salvar alterações'],
  ])('texto corrido: %s', (step) => expect(cited(step)).toBe(false))

  it.each([
    ['Em vez de pressionar Escape para fechar painel, toque no X no canto superior direito'],
    ['Não pressione Escape para fechar painel; toque em “X”'],
    ['Para fechar painel, toque no ícone de fechar'],
    ['Para fechar painel, localize o X no canto e toque nele'],
  ])('X de fechar confirmado na tela serve de alternativa: %s', (step) => {
    expect(cited(step, 'Fechar painel', [], true)).toBe(false)
    expect(cited(step, 'Fechar painel', [], false)).toBe(true)
  })

  it.each([
    ['Não pressione Escape para fechar painel; confira se o foco volta ao botão de abertura'],
    ['Não pressione Escape para fechar painel e não toque no X'],
    ['Em vez de tocar no X para fechar painel, confira o foco'],
    ['Não pressione Escape para fechar painel; confira o X no canto'],
    ['Para fechar painel, confira o eixo X'],
    ['Toque no ícone de fechar painel'],
  ])('X de fechar confirmado na tela, mas sem mandar usá-lo: %s', (step) => {
    expect(cited(step, 'Fechar painel', [], true)).toBe(true)
  })

  it.each([
    ['evite então pressionar Escape', true],
    ['evite depois pressionar Escape', true],
    ['não convém então pressionar Escape', true],
    ['evite sair e pressionar Escape', true],
    ['evite sair e então pressionar Escape', true],
    ['confira o nome sem sair e então pressione Escape', false],
    ['confira o nome sem sair então pressione Escape', false],
    ['confira o nome sem pressa e depois pressione Escape', false],
  ])('negação e "então": %s', (order, expected) => {
    expect(cited(`Para fechar painel, ${order}; confira se o foco volta ao botão de abertura`, 'Fechar painel', [])).toBe(expected)
  })

  it('o X de fechar não é alternativa a uma ação que não seja de fechar', () => {
    const step = (action: string) => `Em vez de pressionar Escape para ${action}, toque no X do painel “Sessões”`
    expect(cited(step('fechar edição'), 'Fechar edição', [], true)).toBe(false)
    expect(cited(step('cancelar edição'), 'Cancelar edição', [], true)).toBe(true)
  })

  it('o X recusado por falta de prova vale quando a correção a traz', () => {
    expect(cited('Toque no X', 'X', [], true)).toBe(false)
    expect(cited('Toque no X', 'X', [], false)).toBe(true)
  })

  it('o controle confirmado pode vir no passo seguinte; sem nenhum, a finalidade remete ao nome recusado', () => {
    expect(cited(['Para salvar alterações, preencha o nome', 'Clique em Aplicar'])).toBe(false)
    expect(cited(['Para salvar alterações, preencha o nome', 'Selecione-o no menu'])).toBe(true)
    expect(cited(['Não pressione Enter para salvar alterações', 'Clique em Aplicar'])).toBe(false)
    expect(cited(['Clique em Aplicar', 'Não pressione Enter para salvar alterações'])).toBe(true)
  })

  it('controle confirmado que contém o nome recusado não conta; o recusado ao lado dele conta', () => {
    const controls = ['Salvar alterações do pedido']
    expect(cited('Clique em Salvar alterações do pedido', 'Salvar alterações', controls)).toBe(false)
    expect(cited('Clique em Salvar alterações do pedido e em Salvar alterações', 'Salvar alterações', controls)).toBe(true)
    expect(cited('Clique em Salvar alterações do pedido para salvar alterações', 'Salvar alterações', controls)).toBe(false)
    // Confirmar um nome mais curto não libera o recusado.
    expect(cited('Clique em Salvar alterações', 'Salvar alterações', ['Salvar'])).toBe(true)
  })

  it('nome de uma letra ou símbolo', () => {
    expect(cited('A lista aparece. A primeira linha é a nova', 'A')).toBe(false)
    expect(cited('Clique em A', 'A')).toBe(true)
    expect(cited('Veja o painel B', 'B')).toBe(true)
    expect(cited('O + fica no topo', '+')).toBe(true)
  })
})
