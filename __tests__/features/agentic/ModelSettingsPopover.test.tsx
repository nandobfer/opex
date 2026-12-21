/** @vitest-environment happy-dom */
import '../../helpers/integrations-render'


import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * OPE-126: modelo da mesa = texto do modelo/variante em uso + um único botão de configuração que abre
 * "Modelos por etapa" (padrão da aba Agentes da central). Cada etapa grava na hora o próprio papel.
 */

const mocks = vi.hoisted(() => ({ setWorkbenchModel: vi.fn(), setForkModel: vi.fn(), pending: { isPending: false, variables: undefined as { role: string } | undefined } }))

const MODELS = [
  { id: 'anthropic/opus', name: 'Claude Opus', group: 'Anthropic', variants: ['low', 'high'] },
  { id: 'openai/gpt-5', name: 'GPT-5', group: 'OpenAI', variants: [] },
]

vi.mock('framer-motion', () => framerMotionMock())
vi.mock("@/features/ai/hooks/useAi", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ useAiModelsByModality: () => ({ data: MODELS, isLoading: false, isError: false, error: null }), useAiModels: () => ({ data: MODELS, isLoading: false, isError: false, error: null }) }))(importOriginal)) as Record<string, unknown>) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ useAiModelsByModality: () => ({ data: MODELS, isLoading: false, isError: false, error: null }), useAiModels: () => ({ data: MODELS, isLoading: false, isError: false, error: null }) }))(importOriginal)) as Record<string, unknown>) }))(importOriginal)) as Record<string, unknown>), }))
/** Busca simplificada: o gatilho e um botão por modelo (o popover da busca não interessa aqui). */
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/components/model-picker/ModelSearchPicker", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({
  ModelSearchPicker: ({ trigger, models, onPick }: { trigger: React.ReactElement; models: { data: typeof MODELS }; onPick: (model: (typeof MODELS)[number]) => void }) => (
    <div>
      {trigger}
      {models.data.map((model) => (
        <button key={model.id} type="button" onClick={() => onPick(model)}>
          escolher {model.name}
        </button>
      ))}
    </div>
  ),
}))(importOriginal)) as Record<string, unknown>), }))
/** Select simplificado: um botão por opção (o portal do Radix Select não abre no DOM de teste). */
vi.mock('@/components/ui/select', async () => {
  const React = await import('react')
  const Ctx = React.createContext<(value: string) => void>(() => undefined)
  return {
    Select: ({ onValueChange, children }: { onValueChange: (value: string) => void; children: React.ReactNode }) => <Ctx.Provider value={onValueChange}>{children}</Ctx.Provider>,
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => {
      const change = React.useContext(Ctx)
      return (
        <button type="button" onClick={() => change(value)}>
          variante {children}
        </button>
      )
    },
  }
})
vi.mock("@nandobfer/integracoes/modules/react/ui/select", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (async () => {
  const React = await import('react')
  const Ctx = React.createContext<(value: string) => void>(() => undefined)
  return {
    Select: ({ onValueChange, children }: { onValueChange: (value: string) => void; children: React.ReactNode }) => <Ctx.Provider value={onValueChange}>{children}</Ctx.Provider>,
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => {
      const change = React.useContext(Ctx)
      return (
        <button type="button" onClick={() => change(value)}>
          variante {children}
        </button>
      )
    },
  }
})(importOriginal)) as Record<string, unknown>), }))
vi.mock('@/features/agentic/hooks/useAgentic', () => ({ useSetWorkbenchModel: () => ({ mutate: mocks.setWorkbenchModel, ...mocks.pending }) }))
vi.mock('@/features/agentic/hooks/useForks', () => ({ useSetForkModel: () => ({ mutate: mocks.setForkModel, isPending: false }) }))

import { WorkbenchModelSettings } from '@/features/agentic/components/workbench/WorkbenchModelSettings'
import { ForkModelSettings } from '@/features/agentic/components/workbench/ForkModelSettings'
import type { ForkDto, ModelChoiceDto, WorkbenchDto } from '@/features/agentic/types'

const choice = (patch: Partial<ModelChoiceDto> = {}): ModelChoiceDto => ({ model: null, variant: null, overridden: false, inherited: { model: null, variant: null }, source: 'global', inheritedSource: 'global', ...patch })

const models = {
  planning: choice({ model: 'anthropic/opus', variant: 'high', inherited: { model: 'anthropic/opus', variant: 'high' }, source: 'central', inheritedSource: 'central' }),
  implementation: choice({ model: 'openai/gpt-5', overridden: true, inherited: { model: 'anthropic/opus', variant: null }, source: 'workbench', inheritedSource: 'central' }),
  build: choice(),
  pr: choice(),
  fork: choice(),
}

const workbench = (patch: Partial<WorkbenchDto> = {}) => ({ id: 'w1', taskId: 't1', stage: 'plan_review', runState: 'idle', models, ...patch }) as WorkbenchDto

/** Mesa em que a revisão adversária se aplica (OPE-187): o servidor inclui o papel do Agente Adversário. */
const adversarialModels = (patch: Partial<ModelChoiceDto> = {}) => ({
  ...models,
  adversarial: choice({ model: 'openai/gpt-5', inherited: { model: 'openai/gpt-5', variant: null }, source: 'adversary', inheritedSource: 'adversary', ...patch }),
})

const open = (name = 'Configurar modelos por etapa') => {
  fireEvent.click(screen.getByRole('button', { name }))
  return screen.getByRole('dialog', { name: 'Modelos por etapa' })
}
const section = (dialog: HTMLElement, title: string) => within(dialog).getByRole('region', { name: title })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.pending.isPending = false
  mocks.pending.variables = undefined
})

describe('WorkbenchModelSettings', () => {
  it('mostra o modelo e a variante em uso na etapa atual e um único botão de configuração (sem o seletor de modelo e o de variante)', () => {
    render(<WorkbenchModelSettings workbench={workbench({ stage: 'changes_requested' })} />)
    const text = screen.getByRole('status', { name: 'Modelo do Plano: Claude Opus (high), da central' })
    expect(text.textContent).toBe('Claude Opushigh')
    expect(text.querySelectorAll('svg').length).toBe(2)
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Configurar modelos por etapa'])
  })

  it('modelo trocado na mesa fica destacado; com o agente respondendo o botão continua disponível', () => {
    render(<WorkbenchModelSettings workbench={workbench({ stage: 'implementing', runState: 'running' })} />)
    const text = screen.getByRole('status', { name: 'Modelo da Implementação: GPT-5, definido nesta mesa' })
    expect(text.classList.contains('text-primary')).toBe(true)
    expect(screen.getByRole('button', { name: 'Configurar modelos por etapa' }).getAttribute('aria-disabled')).toBeNull()
  })

  it('popover lista as cinco etapas, marca a etapa atual e mostra o padrão herdado com a origem', () => {
    render(<WorkbenchModelSettings workbench={workbench({ stage: 'preview' })} />)
    const button = screen.getByRole('button', { name: 'Configurar modelos por etapa' })
    // O estado do popover fica no próprio botão (o span é só a âncora): leitor de tela e foco corretos.
    expect(button.getAttribute('aria-haspopup')).toBe('dialog')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.parentElement?.getAttribute('aria-expanded')).toBeNull()
    const dialog = open()
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(button.getAttribute('aria-controls')).toBe(dialog.id)
    const titles = within(dialog).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
    expect(titles).toEqual(['Planejamento', 'Implementação', 'Build e ambiente', 'Pull Request', 'Fork da conversa'])
    expect(within(section(dialog, 'Build e ambiente')).getByText('Etapa atual')).toBeTruthy()
    expect(within(dialog).getAllByText('Etapa atual')).toHaveLength(1)
    expect(within(section(dialog, 'Planejamento')).getByText('Claude Opus (high) · da central')).toBeTruthy()
    expect(within(section(dialog, 'Build e ambiente')).getByText('Padrão do agente · do padrão global')).toBeTruthy()
  })

  it('escolher o modelo de outra etapa grava o papel daquela etapa; a variante vai junto com o modelo', () => {
    render(<WorkbenchModelSettings workbench={workbench({ stage: 'plan_review' })} />)
    const dialog = open()
    const pr = section(dialog, 'Pull Request')
    fireEvent.click(within(pr).getByRole('radio', { name: 'Personalizar nesta mesa' }))
    // "Personalizar" só abre os campos: nada é gravado até escolher.
    expect(mocks.setWorkbenchModel).not.toHaveBeenCalled()
    fireEvent.click(within(pr).getByRole('button', { name: 'escolher GPT-5' }))
    expect(mocks.setWorkbenchModel).toHaveBeenCalledWith({ role: 'pr', model: 'openai/gpt-5', variant: null })

    const planning = section(dialog, 'Planejamento')
    fireEvent.click(within(planning).getByRole('radio', { name: 'Personalizar nesta mesa' }))
    fireEvent.click(within(planning).getByRole('button', { name: 'variante low' }))
    expect(mocks.setWorkbenchModel).toHaveBeenLastCalledWith({ role: 'planning', model: 'anthropic/opus', variant: 'low' })
  })

  it('escolher o mesmo modelo herdado grava a troca (fixa o modelo na mesa) em vez de ser ignorada', () => {
    render(<WorkbenchModelSettings workbench={workbench()} />)
    const build = section(open(), 'Build e ambiente')
    fireEvent.click(within(build).getByRole('radio', { name: 'Personalizar nesta mesa' }))
    // O campo abre com o valor herdado; repetir o modelo precisa gravar (regressão: o clique era ignorado).
    expect(within(build).getByRole('button', { name: 'escolher Claude Opus' })).toBeTruthy()
    fireEvent.click(within(build).getByRole('button', { name: 'escolher Claude Opus' }))
    expect(mocks.setWorkbenchModel).toHaveBeenCalledWith({ role: 'build', model: 'anthropic/opus', variant: null })
  })

  it('"Padrão da central" numa etapa trocada volta ao padrão (model: null)', () => {
    render(<WorkbenchModelSettings workbench={workbench()} />)
    const implementation = section(open(), 'Implementação')
    expect(within(implementation).getByRole('radio', { name: 'Personalizar nesta mesa' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(within(implementation).getByRole('radio', { name: 'Padrão da central' }))
    expect(mocks.setWorkbenchModel).toHaveBeenCalledWith({ role: 'implementation', model: null, variant: null })
  })

  it('a etapa em gravação fica destacada com "Alterando" e o texto ao vivo nomeia a etapa', () => {
    mocks.pending.isPending = true
    mocks.pending.variables = { role: 'fork' }
    render(<WorkbenchModelSettings workbench={workbench()} />)
    const dialog = open()
    expect(within(section(dialog, 'Fork da conversa')).getByText('Alterando')).toBeTruthy()
    expect(within(section(dialog, 'Planejamento')).queryByText('Alterando')).toBeNull()
    expect(within(dialog).getByText('Alterando: Fork da conversa')).toBeTruthy()
  })

  it('revisão adversária mostra o modelo do Agente Adversário com a origem; Concluída e central ilegível ocultam tudo', () => {
    const { unmount } = render(<WorkbenchModelSettings workbench={workbench({ stage: 'adversarial_review', models: adversarialModels() })} />)
    expect(screen.getByRole('status', { name: 'Modelo do Agente Adversário: GPT-5, do Agente Adversário' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Configurar modelos por etapa' })).toBeTruthy()
    unmount()
    const done = render(<WorkbenchModelSettings workbench={workbench({ stage: 'done' })} />)
    expect(done.container.innerHTML).toBe('')
    done.unmount()
    const unreadable = render(<WorkbenchModelSettings workbench={workbench({ models: null })} />)
    expect(unreadable.container.innerHTML).toBe('')
  })
})

describe('WorkbenchModelSettings · Agente Adversário (OPE-187)', () => {
  it('com a revisão adversária na trilha, o popover traz a seção do Agente Adversário depois da Implementação, herdando da aba do agente', () => {
    render(<WorkbenchModelSettings workbench={workbench({ models: adversarialModels() })} />)
    const dialog = open()
    const titles = within(dialog).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
    expect(titles).toEqual(['Planejamento', 'Implementação', 'Agente Adversário', 'Build e ambiente', 'Pull Request', 'Fork da conversa'])
    const adversary = section(dialog, 'Agente Adversário')
    expect(within(adversary).getByRole('radio', { name: 'Padrão do Agente Adversário' }).getAttribute('aria-checked')).toBe('true')
    expect(within(adversary).getByText('GPT-5 · do Agente Adversário')).toBeTruthy()
  })

  it('sem a revisão adversária na mesa, a seção não é oferecida', () => {
    render(<WorkbenchModelSettings workbench={workbench()} />)
    expect(within(open()).queryByRole('region', { name: 'Agente Adversário' })).toBeNull()
  })

  it('personalizar grava o papel adversarial; voltar ao padrão envia model: null', () => {
    const { unmount } = render(<WorkbenchModelSettings workbench={workbench({ models: adversarialModels() })} />)
    const adversary = section(open(), 'Agente Adversário')
    fireEvent.click(within(adversary).getByRole('radio', { name: 'Personalizar nesta mesa' }))
    fireEvent.click(within(adversary).getByRole('button', { name: 'escolher Claude Opus' }))
    expect(mocks.setWorkbenchModel).toHaveBeenCalledWith({ role: 'adversarial', model: 'anthropic/opus', variant: null })
    unmount()

    const overridden = adversarialModels({ model: 'anthropic/opus', overridden: true, source: 'workbench' })
    render(<WorkbenchModelSettings workbench={workbench({ models: overridden })} />)
    fireEvent.click(within(section(open(), 'Agente Adversário')).getByRole('radio', { name: 'Padrão do Agente Adversário' }))
    expect(mocks.setWorkbenchModel).toHaveBeenLastCalledWith({ role: 'adversarial', model: null, variant: null })
  })

  it('na revisão adversária o texto reflete a troca desta mesa e a seção é a etapa atual', () => {
    const overridden = adversarialModels({ model: 'anthropic/opus', variant: 'high', overridden: true, source: 'workbench' })
    render(<WorkbenchModelSettings workbench={workbench({ stage: 'adversarial_review', runState: 'running', models: overridden })} />)
    const text = screen.getByRole('status', { name: 'Modelo do Agente Adversário: Claude Opus (high), definido nesta mesa' })
    expect(text.classList.contains('text-primary')).toBe(true)
    const dialog = open()
    expect(within(section(dialog, 'Agente Adversário')).getByText('Etapa atual')).toBeTruthy()
    expect(within(dialog).getAllByText('Etapa atual')).toHaveLength(1)
  })

  it('a troca em gravação nomeia o Agente Adversário no texto ao vivo', () => {
    mocks.pending.isPending = true
    mocks.pending.variables = { role: 'adversarial' }
    render(<WorkbenchModelSettings workbench={workbench({ models: adversarialModels() })} />)
    const dialog = open()
    expect(within(section(dialog, 'Agente Adversário')).getByText('Alterando')).toBeTruthy()
    expect(within(dialog).getByText('Alterando: Agente Adversário')).toBeTruthy()
  })
})

describe('ForkModelSettings', () => {
  const fork = { id: 'f1', number: 2, model: choice({ model: 'anthropic/opus', inherited: { model: 'anthropic/opus', variant: null }, source: 'workbench', inheritedSource: 'workbench' }) } as unknown as ForkDto

  it('"Este fork" vem primeiro e troca só o fork; as etapas da mesa seguem no mesmo popover', () => {
    render(<ForkModelSettings workbench={workbench()} fork={fork} />)
    expect(screen.getByRole('status', { name: 'Modelo do fork: Claude Opus, definido nesta mesa' })).toBeTruthy()
    const dialog = open('Configurar modelos do fork e das etapas')
    const titles = within(dialog).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
    expect(titles[0]).toBe('Este fork')
    expect(titles).toContain('Fork da conversa')
    const own = section(dialog, 'Este fork')
    expect(within(own).getByText('Claude Opus · definido nesta mesa')).toBeTruthy()
    fireEvent.click(within(own).getByRole('radio', { name: 'Personalizar neste fork' }))
    fireEvent.click(within(own).getByRole('button', { name: 'escolher GPT-5' }))
    expect(mocks.setForkModel).toHaveBeenCalledWith({ model: 'openai/gpt-5', variant: null })
    expect(mocks.setWorkbenchModel).not.toHaveBeenCalled()
    // Só "Este fork" é marcado como atual no popover do fork.
    expect(within(dialog).getAllByText('Etapa atual')).toHaveLength(1)
  })

  it('o popover do fork não mostra o Agente Adversário, mesmo com a revisão adversária na mesa (OPE-187)', () => {
    render(<ForkModelSettings workbench={workbench({ models: adversarialModels() })} fork={fork} />)
    const dialog = open('Configurar modelos do fork e das etapas')
    expect(within(dialog).queryByRole('region', { name: 'Agente Adversário' })).toBeNull()
    expect(within(dialog).getByRole('region', { name: 'Implementação' })).toBeTruthy()
  })
})

describe('controles da mesa e do fork (estático)', () => {
  it('as barras da mesa e do fork não usam mais o seletor antigo (modelo + botão de variante) nem select nativo', async () => {
    const { readFileSync, readdirSync } = await import('node:fs')
    const { join } = await import('node:path')
    const dir = join(process.cwd(), 'src/features/agentic/components/workbench')
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.tsx'))) {
      const source = readFileSync(join(dir, file), 'utf8')
      expect(source, file).not.toContain('ModelOverridePicker')
      expect(source, file).not.toMatch(/<select[\s>]/)
    }
  })
})
