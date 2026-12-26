/** @vitest-environment happy-dom */
import '../../helpers/integrations-render'


import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { framerMotionMock } from '../../helpers/framer-motion'

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), reconnect: vi.fn(), openFork: vi.fn(), setPreview: vi.fn(), sendLive: vi.fn() }))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@/features/agentic/hooks/useForks', () => ({ useOpenFork: () => ({ mutate: mocks.openFork, isPending: false }) }))
vi.mock('@/features/agentic/hooks/useAgentic', () => ({
  useWorkbenchAction: () => ({ mutate: mocks.mutate, isPending: false }),
  useWorkbenchReconnect: () => ({ mutateAsync: mocks.reconnect, isPending: false }),
  useSetWorkbenchModel: () => ({ mutate: vi.fn(), isPending: false }),
  useSetWorkbenchPreview: () => ({ mutate: mocks.setPreview, isPending: false }),
  useSendWorkbenchLiveMessage: () => ({ mutate: mocks.sendLive, isPending: false }),
}))
vi.mock('@/features/adversarial-agent/components/workbench/AdversarialActions', () => ({ AdversarialActions: () => <p>decisões do adversário</p> }))
vi.mock("@/features/ai/hooks/useAi", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ useAiModelsByModality: () => ({ data: [{ id: 'anthropic/opus', name: 'Claude Opus', group: 'Anthropic', variants: [] }], isLoading: false, isError: false, error: null }), useAiModels: () => ({ data: [{ id: 'anthropic/opus', name: 'Claude Opus', group: 'Anthropic', variants: [] }], isLoading: false, isError: false, error: null }) }))(importOriginal)) as Record<string, unknown>) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi", async (importOriginal) => [Object.getOwnPropertyDescriptors((await (async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ useAiModelsByModality: () => ({ data: [{ id: 'anthropic/opus', name: 'Claude Opus', group: 'Anthropic', variants: [] }], isLoading: false, isError: false, error: null }), useAiModels: () => ({ data: [{ id: 'anthropic/opus', name: 'Claude Opus', group: 'Anthropic', variants: [] }], isLoading: false, isError: false, error: null }) }))(importOriginal)) as Record<string, unknown>) }))(importOriginal)) as object)].reduce((target, descriptors) => Object.defineProperties(target, descriptors), { ...(await importOriginal<Record<string, unknown>>()) }))

import { ActionBar } from '@/features/agentic/components/workbench/ActionBar'
import { ACTION_FORM_POPOVER_TEST_ID } from '@/features/agentic/components/workbench/ActionFormPopover'
import { ReplyTargetProvider } from '@/components/agent-reply/ReplyTargetProvider'
import { Markdown } from '@/components/ui/markdown'
import type { WorkbenchDto } from '@/features/agentic/types'

const workbench = (patch: Partial<WorkbenchDto>): WorkbenchDto => ({
  id: 'w1',
  centralId: 'c1',
  taskId: 't1',
  taskCode: 'GO-DEV-1',
  taskTitle: 'Tarefa',
  stage: 'plan_review',
  runState: 'idle',
  error: null,
  sessionId: 's1',
  sessionDirectory: '/repo',
  branch: null,
  worktreePath: null,
  port: null,
  previewUrl: null,
  previewHealthy: null,
  agenticFlow: 'preview',
  buildQueuePosition: null,
  slotQueue: null,
  plans: [],
  pr: null,
  pendingPermissions: [],
  pendingForms: [],
  usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0 },
  lastStage: null,
  liveChat: false,
  adversarial: false,
  turnStartedAt: null,
  stoppedByUser: false,
  reconnect: null,
  startedAt: '2026-10-09T12:00:00.000Z',
  completedAt: null,
  updatedAt: '2026-10-09T12:00:00.000Z',
  ...patch,
})

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
})

const mouse = { pointerType: 'mouse' }
const popover = () => screen.queryByTestId(ACTION_FORM_POPOVER_TEST_ID)
const textarea = (label: string) => screen.getByLabelText(label, { selector: 'textarea' }) as HTMLTextAreaElement
// O Radix registra o "clique fora" no próximo tique depois de abrir; com o botão principal espera o `click`.
const clickOutside = async () => {
  await act(() => new Promise((resolve) => setTimeout(resolve, 5)))
  fireEvent.pointerDown(document.body, { button: 0, pointerType: 'mouse' })
  fireEvent.click(document.body)
}

describe('ActionBar', () => {
  it('chat durante a execução ligado: com o agente trabalhando, envia a mensagem ao turno atual', () => {
    render(<ActionBar workbench={workbench({ stage: 'implementing', runState: 'running', liveChat: true })} />)
    const field = screen.getByLabelText('Mensagem para o agente em execução')
    const send = screen.getByRole('button', { name: /Enviar ao agente/ })
    expect(send.hasAttribute('disabled')).toBe(true)
    fireEvent.change(field, { target: { value: '  use o componente X  ' } })
    fireEvent.click(send)
    expect(mocks.sendLive).toHaveBeenCalledWith({ text: 'use o componente X' }, expect.anything())
    expect(screen.getByRole('button', { name: /Parar/ })).toBeTruthy()
  })

  it('chat durante a execução: desligado ou com a mesa parada, o campo não aparece', () => {
    const { rerender } = render(<ActionBar workbench={workbench({ stage: 'implementing', runState: 'running', liveChat: false })} />)
    expect(screen.queryByLabelText('Mensagem para o agente em execução')).toBeNull()
    rerender(<ActionBar workbench={workbench({ liveChat: true })} />)
    expect(screen.queryByLabelText('Mensagem para o agente em execução')).toBeNull()
  })

  it('Agente Adversário: a revisão não recebe mensagens; o bloqueio mostra as decisões do adversário', () => {
    const { rerender } = render(<ActionBar workbench={workbench({ stage: 'adversarial_review', runState: 'running', liveChat: true })} />)
    expect(screen.queryByLabelText('Mensagem para o agente em execução')).toBeNull()
    expect(screen.queryByText('decisões do adversário')).toBeNull()
    rerender(<ActionBar workbench={workbench({ stage: 'adversarial_blocked', runState: 'idle' })} />)
    expect(screen.getByText('decisões do adversário')).toBeTruthy()
    rerender(<ActionBar workbench={workbench({ stage: 'adversarial_review', runState: 'failed', error: 'tempo esgotado' })} />)
    expect(screen.getByText('decisões do adversário')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Reconectar/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeTruthy()
  })

  it('chat durante a execução: citar uma linha com o agente trabalhando preenche o campo da mensagem', () => {
    render(
      <ReplyTargetProvider>
        <Markdown>{'Arquivo errado'}</Markdown>
        <ActionBar workbench={workbench({ stage: 'implementing', runState: 'running', liveChat: true })} />
      </ReplyTargetProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Citar no campo de resposta' }))
    expect((screen.getByLabelText('Mensagem para o agente em execução') as HTMLTextAreaElement).value).toBe('> Arquivo errado\n\n')
  })

  it('citar uma linha da saída sem campo aberto abre o feedback da etapa já com a citação', () => {
    render(
      <ReplyTargetProvider>
        <Markdown>{'O botão fica no rodapé'}</Markdown>
        <ActionBar workbench={workbench({ stage: 'preview', previewUrl: 'http://localhost:4001' })} />
      </ReplyTargetProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Citar no campo de resposta' }))
    expect(textarea('O que está errado?').value).toBe('> O botão fica no rodapé\n\n')
  })

  it('na revisão do plano, a citação abre o popover do Implementar com "Informações adicionais" (D4)', () => {
    render(
      <ReplyTargetProvider>
        <Markdown>{'Passo 1'}</Markdown>
        <ActionBar workbench={workbench({})} />
      </ReplyTargetProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Citar no campo de resposta' }))
    expect(popover()).toBeTruthy()
    expect(textarea('Informações adicionais (opcional)').value).toBe('> Passo 1\n\n')
  })

  it('plano pronto: implementar ou pedir correção (texto vai ao planejador)', () => {
    render(<ActionBar workbench={workbench({})} />)
    fireEvent.click(screen.getByRole('button', { name: /Implementar/ }))
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'implement', text: undefined }, expect.anything())

    fireEvent.click(screen.getByRole('button', { name: /Solicitar correção do plano/ }))
    const field = textarea('O que precisa mudar no plano?')
    fireEvent.change(field, { target: { value: 'Use o componente X' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar ao planejador/ }))
    expect(mocks.mutate).toHaveBeenLastCalledWith({ action: 'revise-plan', text: 'Use o componente X' }, expect.anything())
  })

  it('plano pronto: sem o campo "Informações adicionais" solto na mesa (OPE-245)', () => {
    render(<ActionBar workbench={workbench({})} />)
    expect(screen.queryByLabelText('Informações adicionais (opcional)')).toBeNull()
    expect(popover()).toBeNull()
  })

  it('hover no Implementar abre "Informações adicionais"; clicar fora fecha e o texto volta ao reabrir; o botão envia o texto', async () => {
    render(<ActionBar workbench={workbench({})} />)
    const implement = screen.getByRole('button', { name: /^Implementar$/ })
    fireEvent.pointerEnter(implement, mouse)
    expect(popover()).toBeTruthy()
    fireEvent.change(textarea('Informações adicionais (opcional)'), { target: { value: 'Use o componente X' } })
    fireEvent.pointerLeave(implement, mouse)
    expect(popover()).toBeTruthy()
    await clickOutside()
    expect(popover()).toBeNull()
    fireEvent.pointerEnter(implement, mouse)
    expect(textarea('Informações adicionais (opcional)').value).toBe('Use o componente X')
    fireEvent.click(implement)
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'implement', text: 'Use o componente X' }, expect.anything())
  })

  it('o envio pelo popover do Implementar manda o texto e, com sucesso, limpa o rascunho e fecha', () => {
    mocks.mutate.mockImplementation((_input: unknown, options: { onSuccess: () => void }) => options.onSuccess())
    const { unmount } = render(<ActionBar workbench={workbench({})} />)
    fireEvent.pointerEnter(screen.getByRole('button', { name: /^Implementar$/ }), mouse)
    fireEvent.change(textarea('Informações adicionais (opcional)'), { target: { value: 'Regra X' } })
    const submits = screen.getAllByRole('button', { name: /Implementar/ })
    fireEvent.click(submits.at(-1)!)
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'implement', text: 'Regra X' }, expect.anything())
    expect(popover()).toBeNull()
    unmount()
    render(<ActionBar workbench={workbench({})} />)
    fireEvent.pointerEnter(screen.getByRole('button', { name: /^Implementar$/ }), mouse)
    expect(textarea('Informações adicionais (opcional)').value).toBe('')
    mocks.mutate.mockReset()
  })

  it('o texto do popover sobrevive a desmontar a barra (rascunho no navegador, como o chat)', () => {
    const { unmount } = render(<ActionBar workbench={workbench({})} />)
    fireEvent.pointerEnter(screen.getByRole('button', { name: /Solicitar correção do plano/ }), mouse)
    fireEvent.change(textarea('O que precisa mudar no plano?'), { target: { value: 'Mude o passo 2' } })
    unmount()
    render(<ActionBar workbench={workbench({})} />)
    fireEvent.pointerEnter(screen.getByRole('button', { name: /Solicitar correção do plano/ }), mouse)
    expect(textarea('O que precisa mudar no plano?').value).toBe('Mude o passo 2')
  })

  it('"Solicitar correção do plano" abre no hover o mesmo popover; clicar fora preserva o texto; um popover aberto por vez', async () => {
    render(<ActionBar workbench={workbench({})} />)
    const revise = screen.getByRole('button', { name: 'Solicitar correção do plano' })
    fireEvent.pointerEnter(revise, mouse)
    expect(popover()).toBeTruthy()
    expect(revise.getAttribute('aria-expanded')).toBe('true')
    fireEvent.change(textarea('O que precisa mudar no plano?'), { target: { value: 'Use o componente Y' } })
    await clickOutside()
    expect(popover()).toBeNull()
    // Hover no Implementar troca o popover aberto (o mesmo componente, outro conteúdo).
    fireEvent.pointerEnter(revise, mouse)
    fireEvent.pointerEnter(screen.getByRole('button', { name: /^Implementar$/ }), mouse)
    expect(screen.getAllByTestId(ACTION_FORM_POPOVER_TEST_ID)).toHaveLength(1)
    expect(screen.queryByLabelText('O que precisa mudar no plano?', { selector: 'textarea' })).toBeNull()
    expect(textarea('Informações adicionais (opcional)')).toBeTruthy()
    fireEvent.pointerEnter(revise, mouse)
    expect(textarea('O que precisa mudar no plano?').value).toBe('Use o componente Y')
    // A linha de botões continua visível com o popover aberto.
    expect(screen.getByRole('button', { name: /Abrir fork/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Enviar ao planejador/ }))
    expect(mocks.mutate).toHaveBeenLastCalledWith({ action: 'revise-plan', text: 'Use o componente Y' }, expect.anything())
  })

  it('F2: popover aberto cuja ação sai da etapa é esquecido e não volta aberto sozinho', () => {
    const { rerender } = render(<ActionBar workbench={workbench({})} />)
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Solicitar correção do plano' }), mouse)
    expect(popover()).toBeTruthy()
    rerender(<ActionBar workbench={workbench({ stage: 'planning', runState: 'running' })} />)
    expect(popover()).toBeNull()
    rerender(<ActionBar workbench={workbench({})} />)
    expect(popover()).toBeNull()
  })

  it('F3: citar uma linha com o popover de correção aberto insere a citação e mantém o popover aberto', async () => {
    render(
      <ReplyTargetProvider>
        <Markdown>{'Passo 3'}</Markdown>
        <ActionBar workbench={workbench({})} />
      </ReplyTargetProvider>,
    )
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Solicitar correção do plano' }), mouse)
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)))
    const quote = screen.getByRole('button', { name: 'Citar no campo de resposta' })
    fireEvent.pointerDown(quote, { button: 0, pointerType: 'mouse' })
    fireEvent.click(quote)
    expect(popover()).toBeTruthy()
    expect(textarea('O que precisa mudar no plano?').value).toBe('> Passo 3\n\n')
  })

  it.each([
    ['request-correction', { stage: 'preview', previewUrl: 'http://localhost:4001' }, 'Solicitar correção', 'O que está errado?'],
    ['reopen', { stage: 'done' }, 'Reabrir mesa', 'O que fazer agora?'],
  ] as const)('feedback %s também abre o popover no hover (D1)', (action, patch, button, title) => {
    render(<ActionBar workbench={workbench(patch as Partial<WorkbenchDto>)} />)
    fireEvent.pointerEnter(screen.getByRole('button', { name: button }), mouse)
    expect(popover()).toBeTruthy()
    fireEvent.change(textarea(title), { target: { value: 'Ajuste o rodapé' } })
    fireEvent.click(screen.getAllByRole('button', { name: /Enviar ao planejador|Reabrir e planejar/ }).at(-1)!)
    expect(mocks.mutate).toHaveBeenLastCalledWith({ action, text: 'Ajuste o rodapé' }, expect.anything())
  })

  it('orienta gerar nova prévia e fecha a confirmação quando o commit é superado',async()=>{
    const verification={id:'v',sha:'a'.repeat(40),branch:'task',repo:'org/app',workflow:'ci.yml',source:'workflow' as const,expected:['Tests'],jobs:[],ciFixAttempts:0,limit:null,retries:0,startedAt:'2026-01-01'}
    const bar=(status:'running'|'stale')=><ActionBar workbench={workbench({stage:'preview',previewUrl:'http://localhost:4001',verification:{...verification,status}})}/>
    const {rerender}=render(bar('running'))
    fireEvent.click(screen.getByRole('button',{name:'Aprovar mesmo assim'}))
    expect(await screen.findByText(/Commit aaaaaaa/)).toBeTruthy()
    rerender(bar('stale'))
    expect(await screen.findByText(/O commit mudou/)).toBeTruthy()
    expect(screen.queryByRole('button',{name:/Aprovar/})).toBeNull()
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it('confirma a exceção para o SHA visível e permite cancelar', async()=>{
    const sha='a'.repeat(40)
    render(<ActionBar workbench={workbench({stage:'preview',previewUrl:'http://localhost:4001',verification:{id:'v',sha,branch:'task',repo:'org/app',workflow:'ci.yml',source:'workflow',status:'running',expected:['Tests'],jobs:[],ciFixAttempts:0,limit:null,retries:0,startedAt:'2026-01-01'}})}/> )
    const open=()=>fireEvent.click(screen.getByRole('button',{name:'Aprovar mesmo assim'}))
    open()
    fireEvent.click(await screen.findByText('Cancelar'))
    expect(mocks.mutate).not.toHaveBeenCalled()
    open()
    expect(await screen.findByText(/Commit aaaaaaa/)).toBeTruthy()
    fireEvent.click(screen.getAllByText('Aprovar mesmo assim').at(-1)!)
    expect(mocks.mutate).toHaveBeenCalledWith({action:'approve',approval:{id:'v',sha,force:true}})
  })

  it('campo de informações adicionais só aparece na revisão do plano', () => {
    render(<ActionBar workbench={workbench({ stage: 'preview', previewUrl: 'http://localhost:4001' })} />)
    expect(screen.queryByLabelText('Informações adicionais (opcional)')).toBeNull()
  })

  it('prévia pronta: sem Abrir prévia na barra; solicitar correção (ícone) e aprovar', () => {
    render(<ActionBar workbench={workbench({ stage: 'preview', previewUrl: 'http://localhost:4001' })} />)
    expect(screen.queryByRole('link', { name: /Abrir prévia/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Aprovar e abrir PR' })).toBeTruthy()
    const correction = screen.getByRole('button', { name: 'Solicitar correção' })
    expect(correction.textContent?.trim()).toBe('')
    fireEvent.click(correction)
    expect(textarea('O que está errado?')).toBeTruthy()
  })

  it('sem PR aberto o botão é "Aprovar e abrir PR"; com PR aberto, só "Aprovar"', () => {
    const pr = { number: 12, url: 'https://github.com/org/app/pull/12', mergedAt: null }
    const { unmount } = render(<ActionBar workbench={workbench({ stage: 'preview', previewUrl: 'http://localhost:4001' })} />)
    expect(screen.getByRole('button', { name: 'Aprovar e abrir PR' })).toBeTruthy()
    unmount()
    const open = render(<ActionBar workbench={workbench({ stage: 'preview', previewUrl: 'http://localhost:4001', pr: { ...pr, state: 'open' } } as never)} />)
    expect(screen.getByRole('button', { name: 'Aprovar' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Aprovar e abrir PR/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar' }))
    expect(screen.getByText(/atualizar o PR #12/)).toBeTruthy()
    open.unmount()
    render(<ActionBar workbench={workbench({ stage: 'preview', previewUrl: 'http://localhost:4001', pr: { ...pr, state: 'closed' } } as never)} />)
    expect(screen.getByRole('button', { name: 'Aprovar e abrir PR' })).toBeTruthy()
  })

  it('divisor vertical entre o modelo em uso (texto + configuração) e a chave Gerar prévia (oculto junto com a chave)', () => {
    const models = {
      planning: { model: 'anthropic/opus', variant: null, overridden: false },
      implementation: { model: null, variant: null, overridden: false },
      build: { model: null, variant: null, overridden: false },
      pr: { model: null, variant: null, overridden: false },
    }
    const { unmount } = render(<ActionBar workbench={workbench({ stage: 'plan_review', models } as never)} />)
    const divider = screen.getByTestId('workbench-actions-divider')
    expect(divider.getAttribute('aria-orientation')).toBe('vertical')
    const picker = screen.getByRole('button', { name: 'Configurar modelos por etapa' })
    expect(picker.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(divider.compareDocumentPosition(screen.getByText('Gerar prévia')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Rótulo à esquerda da chave.
    const label = screen.getByText('Gerar prévia')
    expect(label.compareDocumentPosition(screen.getByRole('checkbox', { name: 'Gerar prévia' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    unmount()
    render(<ActionBar workbench={workbench({ stage: 'done' })} />)
    expect(screen.queryByTestId('workbench-actions-divider')).toBeNull()
  })

  it('modelo em uso da etapa e o botão de configuração ficam à esquerda, fora da linha de botões (sem o seletor antigo)', () => {
    const models = {
      planning: { model: 'anthropic/opus', variant: null, overridden: false },
      implementation: { model: null, variant: null, overridden: false },
      build: { model: null, variant: null, overridden: false },
      pr: { model: null, variant: null, overridden: false },
    }
    render(<ActionBar workbench={workbench({ stage: 'plan_review', models } as never)} />)
    const text = screen.getByRole('status', { name: /Modelo do Plano: Claude Opus/ })
    expect(text.textContent).toBe('Claude Opus')
    const picker = screen.getByRole('button', { name: 'Configurar modelos por etapa' })
    expect(screen.queryByRole('button', { name: /Esforço de raciocínio/ })).toBeNull()
    expect(text.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const fork = screen.getByRole('button', { name: /Abrir fork/ })
    expect(picker.compareDocumentPosition(fork) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(fork.parentElement!.contains(picker)).toBe(false)
  })

  it('sem os modelos da central o seletor fica oculto', () => {
    render(<ActionBar workbench={workbench({ stage: 'plan_review', models: null } as never)} />)
    expect(screen.queryByRole('button', { name: 'Configurar modelos por etapa' })).toBeNull()
    expect(screen.queryByTestId('model-in-use')).toBeNull()
  })

  it('prévia pronta: "Gerar nova prévia" (ícone à direita da chave) reconstrói direto, sem campo de texto', () => {
    render(<ActionBar workbench={workbench({ stage: 'preview', previewUrl: 'http://localhost:4001' })} />)
    const button = screen.getByRole('button', { name: 'Gerar nova prévia' })
    expect(button.textContent?.trim()).toBe('')
    expect(button.hasAttribute('aria-disabled')).toBe(false)
    // Ordem: rótulo "Gerar prévia" → chave → Gerar nova prévia.
    const label = screen.getByText('Gerar prévia')
    const toggle = screen.getByRole('checkbox', { name: 'Gerar prévia' })
    expect(label.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(toggle.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(button)
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'rebuild-preview', text: undefined }, expect.anything())
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('"Gerar nova prévia" fica visível e bloqueado fora da prévia pronta ou com a chave desligada', () => {
    const { unmount } = render(<ActionBar workbench={workbench({ stage: 'implementing', runState: 'running' })} />)
    const outside = screen.getByRole('button', { name: 'Gerar nova prévia' })
    expect(outside.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(outside)
    expect(mocks.mutate).not.toHaveBeenCalled()
    unmount()
    render(<ActionBar workbench={workbench({ stage: 'preview', previewUrl: 'http://localhost:4001', agenticFlow: 'auto_pr' })} />)
    const off = screen.getByRole('button', { name: 'Gerar nova prévia' })
    expect(off.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(off)
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it.each(['planning', 'implementing', 'build_queued', 'preview', 'pr_open'] as const)('chave "Gerar prévia" na etapa %s reflete o fluxo da mesa', (stage) => {
    const { unmount } = render(<ActionBar workbench={workbench({ stage })} />)
    expect((screen.getByRole('checkbox', { name: 'Gerar prévia' }) as HTMLInputElement).checked).toBe(true)
    unmount()
    render(<ActionBar workbench={workbench({ stage, agenticFlow: 'auto_pr' })} />)
    expect((screen.getByRole('checkbox', { name: 'Gerar prévia' }) as HTMLInputElement).checked).toBe(false)
  })

  it('chave "Gerar prévia" liga e desliga (inclusive com o agente trabalhando) e fica à esquerda', () => {
    const { unmount } = render(<ActionBar workbench={workbench({ stage: 'implementing', runState: 'running' })} />)
    const toggle = screen.getByRole('checkbox', { name: 'Gerar prévia' }) as HTMLInputElement
    expect(toggle.disabled).toBe(false)
    fireEvent.click(toggle)
    expect(mocks.setPreview).toHaveBeenCalledWith(false)
    unmount()
    render(<ActionBar workbench={workbench({ stage: 'pr_open', agenticFlow: 'auto_pr' })} />)
    const off = screen.getByRole('checkbox', { name: 'Gerar prévia' })
    fireEvent.click(off)
    expect(mocks.setPreview).toHaveBeenLastCalledWith(true)
    expect(off.compareDocumentPosition(screen.getByRole('button', { name: /Abrir fork/ })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it.each(['finishing', 'done'] as const)('chave "Gerar prévia" fica oculta em %s', (stage) => {
    render(<ActionBar workbench={workbench({ stage })} />)
    expect(screen.queryByRole('checkbox', { name: 'Gerar prévia' })).toBeNull()
  })

  it('sem Abrir prévia e Ver PR na barra: Abrir fork é o primeiro da linha', () => {
    const pr = { number: 12, url: 'https://github.com/org/app/pull/12', state: 'open', mergedAt: null }
    render(<ActionBar workbench={workbench({ stage: 'preview', previewUrl: 'http://localhost:4001', pr } as never)} />)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    const fork = screen.getByRole('button', { name: 'Abrir fork' })
    const row = fork.closest('div')!
    const order = Array.from(row.children).map((element) => element.getAttribute('aria-label') ?? element.querySelector('button')?.getAttribute('aria-label'))
    expect(order).toEqual(['Abrir fork', 'Solicitar correção', 'Aprovar'])
  })

  it.each(['pr_open', 'planning', 'implementing', 'preview', 'resolving_conflicts', 'done'] as const)('com PR a barra não mostra Ver PR (o link fica no cabeçalho) — etapa %s', (stage) => {
    const pr = { number: 12, url: 'https://github.com/org/app/pull/12', state: stage === 'done' ? 'merged' : 'open', mergedAt: null }
    render(<ActionBar workbench={workbench({ stage, runState: stage === 'planning' || stage === 'resolving_conflicts' ? 'running' : 'idle', pr } as never)} />)
    expect(screen.queryByRole('link', { name: /Ver PR/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /#12/ })).toBeNull()
  })

  it('Solicitar correção do plano é ícone com nome acessível e o clique abre o popover com o foco no campo', async () => {
    render(<ActionBar workbench={workbench({ stage: 'plan_review' })} />)
    const button = screen.getByRole('button', { name: 'Solicitar correção do plano' })
    expect(button.textContent?.trim()).toBe('')
    expect(button.getAttribute('aria-haspopup')).toBe('dialog')
    fireEvent.click(button)
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)))
    expect(document.activeElement).toBe(textarea('O que precisa mudar no plano?'))
  })

  it('desktop: Abrir fork é ícone (sem texto) e os demais com o rótulo completo (abaixo de lg a linha vira o dock, OPE-166)', () => {
    render(<ActionBar workbench={workbench({ stage: 'preview', previewUrl: 'http://localhost:4001' })} />)
    const fork = screen.getByRole('button', { name: 'Abrir fork' })
    expect(fork.textContent?.trim()).toBe('')
    expect(screen.getByRole('button', { name: 'Aprovar e abrir PR' }).textContent?.trim()).toBe('Aprovar e abrir PR')
    expect(screen.queryByTestId('mobile-action-dock')).toBeNull()
  })

  it('Abrir fork fica bloqueado (com o motivo na dica) enquanto a mesa é excluída', () => {
    render(<ActionBar workbench={workbench({ deletionRequestedAt: '2026-10-09T12:00:00.000Z' } as never)} />)
    const fork = screen.getByRole('button', { name: 'Abrir fork' })
    expect(fork.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(fork)
    expect(screen.queryByLabelText(/O que você quer perguntar ou investigar no fork/)).toBeNull()
  })

  it('executando: só Parar (e Abrir fork); falha mostra o erro e Tentar novamente', () => {
    const { unmount } = render(<ActionBar workbench={workbench({ stage: 'implementing', runState: 'running' })} />)
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent?.trim())).toEqual(['Gerar nova prévia', 'Abrir fork', 'Parar'])
    unmount()
    render(<ActionBar workbench={workbench({ stage: 'building', runState: 'failed', error: 'A prévia não respondeu' })} />)
    expect(screen.getByRole('alert').textContent).toContain('A prévia não respondeu')
    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/ }))
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'retry', text: undefined }, expect.anything())
    expect(screen.getByRole('button', { name: /Voltar ao planejamento/ })).toBeTruthy()
  })

  it('aguardando vaga: mostra a posição e só oferece cancelar a espera (com confirmação)', () => {
    render(<ActionBar workbench={workbench({ slotQueue: { position: 2, action: 'implement' } })} />)
    expect(screen.getByText(/Aguardando vaga na central — posição #2/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Implementar/ })).toBeNull()
    expect(screen.queryByLabelText('Informações adicionais (opcional)')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Cancelar espera/ }))
    expect(mocks.mutate).not.toHaveBeenCalled()
    const confirm = screen.getAllByRole('button', { name: /Cancelar espera/ }).at(-1)!
    fireEvent.click(confirm)
    expect(mocks.mutate).toHaveBeenCalledWith({ action: 'cancel-wait', text: undefined }, expect.anything())
  })

  it('PR com mudanças sem motivo já abre o campo de texto', () => {
    render(<ActionBar workbench={workbench({ stage: 'changes_requested' })} />)
    expect(popover()).toBeTruthy()
    expect(textarea('O que o PR pediu?')).toBeTruthy()
  })

  it('mesa falha com sessão oferece Reconectar (sem reenviar) ao lado de Tentar novamente', () => {
    mocks.reconnect.mockResolvedValue({ runState: 'running', reconnect: { outcome: 'attached', message: null, at: '2026-10-09T12:00:00.000Z' } })
    render(<ActionBar workbench={workbench({ stage: 'planning', runState: 'interrupted', error: 'Conexão perdida' })} />)
    fireEvent.click(screen.getByRole('button', { name: /Reconect/ }))
    expect(mocks.reconnect).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Tentar novamente/ })).toBeTruthy()
  })

  it.each(['plan_review', 'implementing', 'preview', 'pr_open', 'done'] as const)('Abrir fork disponível na etapa %s', (stage) => {
    render(<ActionBar workbench={workbench({ stage, runState: stage === 'implementing' ? 'running' : 'idle' })} />)
    expect(screen.getByRole('button', { name: /Abrir fork/ })).toBeTruthy()
  })

  it('Abrir fork pede a primeira mensagem (obrigatória) e abre o fork', () => {
    const onForkOpened = vi.fn()
    mocks.openFork.mockImplementation((_text: string, options: { onSuccess: (fork: { id: string }) => void }) => options.onSuccess({ id: 'f1' }))
    render(<ActionBar workbench={workbench({})} onForkOpened={onForkOpened} />)
    fireEvent.click(screen.getByRole('button', { name: /Abrir fork/ }))
    const submit = screen.getAllByRole('button', { name: /Abrir fork/ }).at(-1)!
    expect(submit.hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText(/O que você quer perguntar ou investigar no fork/), { target: { value: 'Por que o serviço X?' } })
    fireEvent.click(screen.getAllByRole('button', { name: /Abrir fork/ }).at(-1)!)
    expect(mocks.openFork).toHaveBeenCalledWith({ text: 'Por que o serviço X?', parentForkId: undefined, readOnly: false }, expect.anything())
    expect(onForkOpened).toHaveBeenCalledWith({ id: 'f1' })
  })

  it('mesa falha sem sessão não oferece Reconectar', () => {
    render(<ActionBar workbench={workbench({ stage: 'planning', runState: 'interrupted', sessionId: null })} />)
    expect(screen.queryByRole('button', { name: /Reconectar ao agente/ })).toBeNull()
  })
})
