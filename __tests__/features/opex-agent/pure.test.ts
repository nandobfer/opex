import { describe, expect, it } from 'vitest'
import { applyLiveLine, closeRunningTools, normalizeOpexParts, partsText } from '@/features/opex-agent/live-message'
import { toolIcon } from '@/features/opex-agent/components/tool-icons'
import { fileIcon } from '@/features/opex-agent/components/chat/file-icons'
import { File, FileImage, ListTodo, Wrench } from 'lucide-react'
import { redactToolCalls, selectHistory, stripPastReasoning, withTurnContext } from '@/features/opex-agent/history'
import { clampWords, fallbackTitle, parseTitleOutput } from '@/features/opex-agent/title'
import { closeTab, openTab, pruneTabs, OPEX_DRAFT_TAB } from '@/features/opex-agent/hooks/useOpexTabs'
import { composerDraftsKey, moveDraft, pruneDrafts, setDraft } from '@/features/opex-agent/hooks/useComposerDraft'
import { buildAgentUiScope } from '@/features/opex-agent/components/OpexScopeProvider'
import { reduceStream, splitLines } from '@/features/opex-agent/hooks/useOpexStream'
import { buildChatItems } from '@/features/opex-agent/chat-items'
import { searchSessions } from '@/features/opex-agent/components/OpexSessionsPanel'
import { ignoresGlobalShortcut, isNewSessionShortcut, isOpexShortcut } from '@/features/opex-agent/constants'
import { DEFAULT_OPEX_AGENT_SETTINGS, opexAgentSettingsSchema } from '@/features/opex-agent/schemas'
import type { OpexLiveMessage, OpexMessageDto, OpexSessionDto } from '@/features/opex-agent/types'

const live = (): OpexLiveMessage => ({ id: 'm1', parts: [], startedAt: '2026-10-19T12:00:00.000Z', thinking: false })

describe('resposta ao vivo (applyLiveLine)', () => {
  it('junta textos e raciocínios consecutivos e acompanha a ferramenta do início ao fim', () => {
    let state: OpexLiveMessage | null = applyLiveLine(null, { type: 'turn-start', messageId: 'm1', startedAt: 'agora' })
    state = applyLiveLine(state, { type: 'reasoning-delta', text: 'pensa' })
    expect(state?.thinking).toBe(true)
    state = applyLiveLine(state, { type: 'reasoning-delta', text: 'ndo' })
    state = applyLiveLine(state, { type: 'tool-start', id: 't1', name: 'list_tasks', group: 'tasks', label: 'Listar tarefas' })
    state = applyLiveLine(state, { type: 'tool-start', id: 't1', name: 'list_tasks', group: 'tasks', label: 'Listar tarefas' })
    state = applyLiveLine(state, { type: 'tool-input', id: 't1', input: '{}' })
    state = applyLiveLine(state, { type: 'tool-end', id: 't1', state: 'done', output: '[]', error: null, confirmation: null, durationMs: 12 })
    state = applyLiveLine(state, { type: 'text-delta', text: 'Olá ' })
    state = applyLiveLine(state, { type: 'text-delta', text: 'mundo' })
    expect(state?.thinking).toBe(false)
    expect(state?.parts).toEqual([
      { type: 'reasoning', text: 'pensando' },
      { type: 'tool', id: 't1', name: 'list_tasks', group: 'tasks', label: 'Listar tarefas', state: 'done', input: '{}', output: '[]', error: null, confirmation: null, durationMs: 12 },
      { type: 'text', text: 'Olá mundo' },
    ])
    expect(partsText(state!.parts)).toBe('Olá mundo')
    expect(applyLiveLine(state, { type: 'turn-end', messageId: 'm1', status: 'complete', error: null })).toBeNull()
  })

  it('Agente Maddox (OPE-216): a espera pelo trabalho em segundo plano entra e sai da resposta ao vivo', () => {
    const waiting = applyLiveLine(live(), { type: 'background', subagents: 2, shells: 1, other: 0 })
    expect(waiting?.background).toEqual({ subagents: 2, shells: 1, other: 0 })
    expect(applyLiveLine(waiting, { type: 'background', subagents: 0, shells: 0, other: 0 })?.background).toBeNull()
  })

  it('OPE-222: os arquivos do tool-end viram cartões na parte e ficam ao normalizar o histórico', () => {
    const file = { id: '6af650affbe1defce0845967', nome: 'cv.pdf', tamanho: 1024, paginas: 1, tipo: 'application/pdf', previaId: null }
    let state = applyLiveLine(live(), { type: 'tool-start', id: 't1', name: 'preparar_curriculo', group: 'documents', label: 'Preparar currículo' })
    state = applyLiveLine(state, { type: 'tool-end', id: 't1', state: 'done', output: '{}', error: null, confirmation: null, durationMs: 5, files: [file] })
    expect(state?.parts[0]).toMatchObject({ type: 'tool', state: 'done', files: [file] })
    expect(normalizeOpexParts(state!.parts)[0]).toMatchObject({ files: [file] })
    const plain = applyLiveLine(applyLiveLine(live(), { type: 'tool-start', id: 't2', name: 'list_tasks', group: 'tasks', label: 'Listar' }), { type: 'tool-end', id: 't2', state: 'done', output: '[]', error: null, confirmation: null, durationMs: 1, files: null })
    expect(plain?.parts[0]).not.toHaveProperty('files')
  })

  it('linhas sem turno ativo são ignoradas e o snapshot substitui o estado', () => {
    expect(applyLiveLine(null, { type: 'text-delta', text: 'x' })).toBeNull()
    expect(applyLiveLine(live(), { type: 'snapshot', status: 'idle', live: null })).toBeNull()
  })

  it('ferramentas rodando viram erro quando o turno é interrompido', () => {
    const parts = closeRunningTools([{ type: 'tool', id: 't', name: 'n', group: null, label: 'n', state: 'running', input: null, output: null, error: null, confirmation: null, durationMs: null }], 'Interrompido')
    expect(parts[0]).toMatchObject({ state: 'error', error: 'Interrompido' })
  })
})

describe('histórico (selectHistory)', () => {
  const turn = (role: 'user' | 'assistant', size: number) => ({ role, modelMessages: [{ role, content: 'x'.repeat(size) }] })

  it('manda tudo enquanto cabe no orçamento', () => {
    const result = selectHistory([turn('user', 10), turn('assistant', 10)], 'resumo', 1000)
    expect(result.omitted).toBe(0)
    expect(result.messages).toHaveLength(2)
  })

  it('corta os turnos antigos, sempre começa pelo usuário e põe o resumo no lugar', () => {
    const stored = [turn('user', 500), turn('assistant', 500), turn('user', 100), turn('assistant', 100), turn('user', 100)]
    const result = selectHistory(stored, 'Usuário pediu tarefas do CRM', 450)
    expect(result.omitted).toBe(2)
    expect(result.messages[0]).toEqual({ role: 'user', content: expect.stringContaining('Usuário pediu tarefas do CRM') })
    expect(result.messages[2]).toMatchObject({ role: 'user' })
  })

  it('a mensagem mais recente entra mesmo acima do orçamento', () => {
    expect(selectHistory([turn('user', 5000)], '', 10).messages).toHaveLength(1)
  })

  it('troca a entrada das chamadas de ferramenta pela versão sem segredos', () => {
    const messages = redactToolCalls(
      [{ role: 'assistant', content: [{ type: 'tool-call', toolName: 'update_integration', input: { secret: 'abc' } }, { type: 'text', text: 'ok' }] }, { role: 'user', content: 'oi' }],
      (name, input) => (name === 'update_integration' ? { secret: '[segredo omitido]' } : input),
    )
    expect(messages[0]).toEqual({ role: 'assistant', content: [{ type: 'tool-call', toolName: 'update_integration', input: { secret: '[segredo omitido]' } }, { type: 'text', text: 'ok' }] })
    expect(messages[1]).toEqual({ role: 'user', content: 'oi' })
  })
})

describe('histórico enviado (raciocínio e contexto do turno)', () => {
  it('tira o raciocínio do assistente e descarta a mensagem que só tinha raciocínio', () => {
    const messages = stripPastReasoning([
      { role: 'user', content: [{ type: 'text', text: 'oi' }] },
      { role: 'assistant', content: [{ type: 'reasoning', text: 'x' }, { type: 'text', text: 'olá' }] },
      { role: 'assistant', content: [{ type: 'redacted-reasoning', data: 'y' }] },
      { role: 'assistant', content: 'texto puro' },
    ])
    expect(messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'oi' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'olá' }] },
      { role: 'assistant', content: 'texto puro' },
    ])
  })

  it('acrescenta o contexto só à última mensagem do usuário, com texto ou partes', () => {
    const history = [{ role: 'user', content: 'antes' }, { role: 'assistant', content: 'ok' }, { role: 'user', content: [{ type: 'image', image: 'x' }] }]
    const messages = withTurnContext(history, 'agora')
    expect(messages[0]).toEqual({ role: 'user', content: 'antes' })
    expect(messages[2]).toEqual({ role: 'user', content: [{ type: 'image', image: 'x' }, { type: 'text', text: '(agora)' }] })
    expect(withTurnContext([{ role: 'user', content: 'oi' }], 'agora')).toEqual([{ role: 'user', content: [{ type: 'text', text: 'oi' }, { type: 'text', text: '(agora)' }] }])
    expect(history[2]).toEqual({ role: 'user', content: [{ type: 'image', image: 'x' }] })
  })
})

describe('título e resumo', () => {
  it('lê o JSON do subagente mesmo com cercas de código, cortando nos limites', () => {
    const parsed = parseTitleOutput('```json\n{"title": "\\"Criar tarefa do CRM.\\"", "summary": "Pediu uma tarefa."}\n```')
    expect(parsed).toEqual({ title: 'Criar tarefa do CRM', summary: 'Pediu uma tarefa.' })
    expect(parseTitleOutput('sem json')).toBeNull()
    expect(parseTitleOutput('{"title": ""}')).toBeNull()
  })

  it('corta em limite de palavra e usa a mensagem do usuário como reserva', () => {
    expect(clampWords('uma frase bem longa para cortar', 15)).toBe('uma frase bem…')
    expect(fallbackTitle('   ')).toBe('Nova sessão')
    expect(fallbackTitle('Quanto apontei hoje?')).toBe('Quanto apontei hoje?')
  })
})

describe('abas de sessão', () => {
  it('abrir ativa e não duplica; fechar a ativa passa para a vizinha ou para a nova sessão', () => {
    let state = openTab({ open: [], active: OPEX_DRAFT_TAB }, 'a')
    state = openTab(state, 'b')
    state = openTab(state, 'a')
    expect(state).toEqual({ open: ['a', 'b'], active: 'a' })
    state = closeTab(state, 'a')
    expect(state).toEqual({ open: ['b'], active: 'b' })
    expect(closeTab(state, 'b')).toEqual({ open: [], active: OPEX_DRAFT_TAB })
  })

  it('remove abas de sessões excluídas', () => {
    expect(pruneTabs({ open: ['a', 'b'], active: 'b' }, [{ id: 'a' }])).toEqual({ open: ['a'], active: 'a' })
    const same = { open: ['a'], active: 'a' }
    expect(pruneTabs(same, [{ id: 'a' }])).toBe(same)
  })
})

describe('rascunho do campo por aba (OPE-195)', () => {
  it('grava, sobrescreve e apaga com texto vazio', () => {
    let drafts = setDraft({}, 'a', 'oi')
    expect(drafts).toEqual({ a: 'oi' })
    drafts = setDraft(drafts, 'a', 'olá')
    expect(drafts).toEqual({ a: 'olá' })
    expect(setDraft(drafts, 'a', 'olá')).toBe(drafts)
    expect(setDraft(drafts, 'a', '')).toEqual({})
    expect(setDraft(drafts, 'b', '')).toBe(drafts)
  })

  it('leva o rascunho da "Nova sessão" para a sessão criada e não mexe quando a origem está vazia', () => {
    expect(moveDraft({ [OPEX_DRAFT_TAB]: 'texto', s1: 'velho' }, OPEX_DRAFT_TAB, 's1')).toEqual({ s1: 'texto' })
    const same = { s1: 'x' }
    expect(moveDraft(same, OPEX_DRAFT_TAB, 's1')).toBe(same)
  })

  it('mantém a "Nova sessão" e as sessões existentes e esquece as excluídas', () => {
    expect(pruneDrafts({ [OPEX_DRAFT_TAB]: 'n', a: '1', b: '2' }, [{ id: 'a' }])).toEqual({ [OPEX_DRAFT_TAB]: 'n', a: '1' })
    const same = { [OPEX_DRAFT_TAB]: 'n', a: '1' }
    expect(pruneDrafts(same, [{ id: 'a' }])).toBe(same)
  })

  it('a chave separa agente, cliente e usuário', () => {
    const client = (clientId: string, userId: string) => ({ clientId, clientName: 'C', userId, userName: 'U', isAdmin: false, http: {} as never })
    const keys = [
      buildAgentUiScope('opex'),
      buildAgentUiScope('maddox'),
      buildAgentUiScope('opex', client('c1', 'u1')),
      buildAgentUiScope('opex', client('c1', 'u2')),
      buildAgentUiScope('opex', client('c2', 'u1')),
    ].map((scope) => composerDraftsKey(scope.tabsKey))
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys[0]).toBe('opex:opex-agent:tabs:v1:composer-drafts:v1')
  })
})

describe('stream e lista do chat', () => {
  it('divide o NDJSON e guarda a resposta recém-terminada até a gravada chegar', () => {
    const { lines, rest } = splitLines('{"type":"turn-start","messageId":"m1","startedAt":"x"}\n{"type":"text-delta","text":"oi"}\n{"type":"pi')
    expect(rest).toBe('{"type":"pi')
    let state = lines.reduce(reduceStream, { live: null, settled: null, status: null, connected: true })
    expect(state.status).toBe('running')
    state = reduceStream(state, { type: 'turn-end', messageId: 'm1', status: 'complete', error: null })
    expect(state.live).toBeNull()
    expect(state.settled?.parts).toEqual([{ type: 'text', text: 'oi' }])

    const message = { id: 'u1', role: 'user' } as OpexMessageDto
    expect(buildChatItems([message], null, state.settled).map((item) => item.kind)).toEqual(['message', 'live'])
    // A gravada chegou: a recém-terminada some (mesmo id).
    expect(buildChatItems([message, { id: 'm1', role: 'assistant' } as OpexMessageDto], null, state.settled)).toHaveLength(2)
  })
})

describe('busca de sessões e atalho', () => {
  const session = (id: string, title: string, summary: string, archived = false) => ({ id, title, summary, archived }) as OpexSessionDto

  it('busca tolerante por título e resumo, separando as arquivadas', () => {
    const list = [session('1', 'Tarefa do CRM', 'campo de e-mail'), session('2', 'Horas de hoje', 'apontamentos'), session('3', 'CRM antigo', '', true)]
    expect(searchSessions(list, 'crn', false).map((item) => item.id)).toEqual(['1'])
    expect(searchSessions(list, 'apontamento', false).map((item) => item.id)).toEqual(['2'])
    expect(searchSessions(list, '', true).map((item) => item.id)).toEqual(['3'])
  })

  it('Ctrl+Shift+O (ou ⌘+Shift+O) abre o agente', () => {
    expect(isOpexShortcut({ key: 'O', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false })).toBe(true)
    expect(isOpexShortcut({ key: 'o', ctrlKey: false, metaKey: true, shiftKey: true, altKey: false })).toBe(true)
    expect(isOpexShortcut({ key: 'o', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false })).toBe(false)
  })

  it('OPE-198: Ctrl+O (ou ⌘+O) é a nova sessão, sem Shift nem Alt', () => {
    const key = (over: Partial<Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>>) => ({ key: 'o', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...over })
    expect(isNewSessionShortcut(key({ ctrlKey: true }))).toBe(true)
    expect(isNewSessionShortcut(key({ key: 'O', ctrlKey: true }))).toBe(true)
    expect(isNewSessionShortcut(key({ metaKey: true }))).toBe(true)
    expect(isNewSessionShortcut(key({ ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isNewSessionShortcut(key({ ctrlKey: true, altKey: true }))).toBe(false)
    expect(isNewSessionShortcut(key({}))).toBe(false)
    expect(isNewSessionShortcut(key({ key: 'p', ctrlKey: true }))).toBe(false)
  })

  it('OPE-198: o atalho global fica com o editor, com o evento já tratado e com a composição (IME)', () => {
    const inside = (selectors: string[]) => ({ closest: (selector: string) => (selectors.some((item) => selector.includes(item)) ? {} : null) }) as unknown as EventTarget
    const event = (over: Partial<Pick<KeyboardEvent, 'defaultPrevented' | 'isComposing' | 'target'>>) => ({ defaultPrevented: false, isComposing: false, target: null, ...over })
    expect(ignoresGlobalShortcut(event({}))).toBe(false)
    expect(ignoresGlobalShortcut(event({ target: inside([]) }))).toBe(false)
    expect(ignoresGlobalShortcut(event({ defaultPrevented: true }))).toBe(true)
    expect(ignoresGlobalShortcut(event({ isComposing: true }))).toBe(true)
    expect(ignoresGlobalShortcut(event({ target: inside(['.cm-editor']) }))).toBe(true)
    expect(ignoresGlobalShortcut(event({ target: inside(['data-shortcut-scope']) }))).toBe(true)
  })
})

describe('schema da configuração', () => {
  it('ativo exige provedor e modelo do agente principal; o subagente pode usar o mesmo', () => {
    expect(opexAgentSettingsSchema.safeParse(DEFAULT_OPEX_AGENT_SETTINGS).success).toBe(true)
    const enabled = opexAgentSettingsSchema.safeParse({ ...DEFAULT_OPEX_AGENT_SETTINGS, enabled: true })
    expect(enabled.success).toBe(false)
    expect(enabled.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['main.provider', 'main.model'])
    expect(opexAgentSettingsSchema.safeParse({ ...DEFAULT_OPEX_AGENT_SETTINGS, enabled: true, main: { ...DEFAULT_OPEX_AGENT_SETTINGS.main, provider: 'gemini', model: 'gemini-3' } }).success).toBe(true)
  })

  it('o OpenCode não é aceito (não executa as ferramentas do app)', () => {
    expect(opexAgentSettingsSchema.safeParse({ ...DEFAULT_OPEX_AGENT_SETTINGS, main: { ...DEFAULT_OPEX_AGENT_SETTINGS.main, provider: 'opencode' } }).success).toBe(false)
  })
})

describe('grupos de ferramenta removidos (MT-19)', () => {
  const removed = { type: 'tool' as const, id: 't1', name: 'list_betas', group: 'beta' as never, label: 'Listar betas', state: 'error' as const, input: '{}', output: null, error: 'Falhou', confirmation: null, durationMs: 40 }

  it('normalizeOpexParts zera só o grupo desconhecido e preserva o resto (dono e portal)', () => {
    const valid = { ...removed, id: 't2', name: 'list_tasks', group: 'tasks' as const }
    const portal = { ...removed, id: 't3', name: 'list_users', group: 'users' as const }
    const text = { type: 'text' as const, text: 'ok' }
    expect(normalizeOpexParts([removed, valid, portal, text])).toEqual([{ ...removed, group: null }, valid, portal, text])
  })

  it('toolIcon e fileIcon usam o ícone genérico para valores desconhecidos', () => {
    expect(toolIcon('beta' as never)).toBe(Wrench)
    expect(toolIcon(null)).toBe(Wrench)
    expect(toolIcon('tasks')).toBe(ListTodo)
    expect(fileIcon('legado' as never)).toBe(File)
    expect(fileIcon('image')).toBe(FileImage)
  })
})
