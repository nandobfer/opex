/** @vitest-environment happy-dom */
import '../../helpers/integrations-render'


import React from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Mesa montada inteira (WorkbenchView + ActionBar + pedidos reais) no celular (OPE-166, opção B do dono,
 * tudo abaixo de `lg`): garante a ligação entre as peças — a faixa de pedidos some no celular, a folha
 * "Pedidos do agente" abre com pedido novo e o "Excluir mesa" da folha recebe a central e confirma.
 */

const mocks = vi.hoisted(() => ({ remove: vi.fn(), replyPermission: vi.fn() }))

// Guia da entrega (OPE-282).
vi.mock('@/features/delivery-guide/hooks/useDeliveryGuide', () => ({ useDeliveryGuide: () => ({ data: undefined, isError: false, refetch: vi.fn() }), useGenerateDeliveryGuide: () => ({ mutate: vi.fn(), isPending: false }) }))
vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@/features/agentic/hooks/useVerifications',()=>({useVerifications:()=>({history:{data:[]},retry:{mutate:vi.fn()}})}))
// Abas de plugins da mesa (slot `workbench.panel`, OPE-172): sem plugins ativos.
vi.mock('@/features/plugins/client/usePluginSlotTabs', () => ({ usePluginSlotTabs: () => [], isPluginTabId: (id: string) => id.startsWith('plugin:') }))
vi.mock('@/features/plugins/client/PluginContribution', () => ({ PluginContribution: () => null }))
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }))
vi.mock('@/features/tasks/hooks/useTasks', () => ({ useTaskDetail: () => ({ data: undefined, isLoading: true, isError: false, error: null, refetch: vi.fn() }) }))
vi.mock('@/features/agentic/hooks/useAgentic', () => ({
  usePrWatchSchedule: () => ({ data: undefined }),
  useWorkbenchAction: () => ({ mutate: vi.fn(), isPending: false }),
  useWorkbenchReconnect: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSetWorkbenchModel: () => ({ mutate: vi.fn(), isPending: false }),
  useSetWorkbenchPreview: () => ({ mutate: vi.fn(), isPending: false }),
  useSendWorkbenchLiveMessage: () => ({ mutate: vi.fn(), isPending: false }),
  useReplyPermission: () => ({ mutate: mocks.replyPermission, isPending: false }),
  useReplyForm: () => ({ mutate: vi.fn(), isPending: false }),
  useSetWorkbenchStage: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteWorkbench: () => ({ mutate: mocks.remove, isPending: false }),
}))
vi.mock('@/features/agentic/hooks/useForks', () => ({ useWorkbenchForks: () => ({ data: [] }), useOpenFork: () => ({ mutate: vi.fn(), isPending: false }) }))
vi.mock('@/features/agentic/hooks/useBuilds', () => ({ useWorkbenchBuilds: () => ({ data: [] }) }))
vi.mock('@/features/agentic/hooks/useWorkbenchStream', () => ({ useWorkbenchStream: () => ({ timeline: { items: [] }, connected: true }) }))
vi.mock("@/features/ai/hooks/useAi", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ useAiModelsByModality: () => ({ data: [], isLoading: false, isError: false, error: null }), useAiModels: () => ({ data: [], isLoading: false, isError: false, error: null }) }))(importOriginal)) as Record<string, unknown>) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi", async (importOriginal) => [Object.getOwnPropertyDescriptors((await (async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ useAiModelsByModality: () => ({ data: [], isLoading: false, isError: false, error: null }), useAiModels: () => ({ data: [], isLoading: false, isError: false, error: null }) }))(importOriginal)) as Record<string, unknown>) }))(importOriginal)) as object)].reduce((target, descriptors) => Object.defineProperties(target, descriptors), { ...(await importOriginal<Record<string, unknown>>()) }))
vi.mock('@/features/agentic/components/workbench/WorkbenchHeader', () => ({ WorkbenchHeader: () => null }))
vi.mock('@/features/agentic/components/workbench/StageSteps', () => ({ StageSteps: () => null }))
vi.mock('@/features/agentic/components/workbench/Timeline', () => ({ Timeline: () => <p>saída ao vivo</p> }))
vi.mock('@/features/agentic/components/workbench/ForksDonePrompt', () => ({ ForksDonePrompt: () => null }))
vi.mock('@/features/adversarial-agent/components/workbench/AdversarialActions', () => ({ AdversarialActions: () => null }))
vi.mock('@/features/adversarial-agent/components/workbench/AdversarialRoundsView', () => ({
  useAdversarialTab: () => ({ visible: false, count: 0 }),
  AdversarialTabNavProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AdversarialRoundsView: () => null,
}))
vi.mock('@/features/architect-agent/components/workbench/ArchitectTab', () => ({ useArchitectTab: () => ({ visible: false, count: 0 }), ArchitectTab: () => null }))
vi.mock('@/features/adversarial-agent/components/workbench/MentorLearningTab', () => ({ useMentorLearningTab: () => ({ visible: false, count: 0 }), MentorLearningTab: () => null }))

import { WorkbenchView } from '@/features/agentic/components/workbench/WorkbenchView'
import { WorkbenchUploadsProvider } from '@/features/agentic/hooks/useWorkbenchFiles'
import { COMPACT_WORKBENCH_QUERY } from '@/features/agentic/hooks/useCompactWorkbench'
import type { CentralDto, WorkbenchDto } from '@/features/agentic/types'

const workbench = (patch: Partial<WorkbenchDto> = {}) =>
  ({
    id: 'w1', centralId: 'c1', taskId: 't1', taskCode: 'OPE-166', taskTitle: 'Mesa no celular', stage: 'implementing', runState: 'running', error: null, sessionId: 's1',
    plans: [], agenticFlow: 'preview', previewUrl: null, pr: null, slotQueue: null, pendingPermissions: [], pendingForms: [], liveChat: false, deletionRequestedAt: null,
    turnStartedAt: null, startedAt: '2026-11-14T12:00:00.000Z', stoppedByUser: false, models: null, ...patch,
  }) as unknown as WorkbenchDto
const central = { id: 'c1', projectName: 'opex' } as unknown as CentralDto
const permission = { id: 'p1', action: 'bash', resources: ['pnpm test'], message: null }

function mockCompact(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn((query: string) => ({ matches: matches && query === COMPACT_WORKBENCH_QUERY, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  })
}

const view = (value: WorkbenchDto) => (
  <WorkbenchUploadsProvider>
    <WorkbenchView workbench={value} central={central} />
  </WorkbenchUploadsProvider>
)

beforeEach(() => vi.clearAllMocks())
afterEach(() => mockCompact(false))

describe('WorkbenchView no celular (OPE-166)', () => {
  it.each([false,true])('preserva a aba ao atualizar o CI e mostra os logs (compacto: %s)',async compact=>{
    mockCompact(compact)
    const verification:NonNullable<WorkbenchDto['verification']>={id:'one',source:'preview',sha:'a'.repeat(40),repo:'org/app',workflow:'preview.yml',branch:'task',expected:['Tipos'],jobs:[],ciFixAttempts:0,limit:null,retries:0,status:'queued',startedAt:'2026-01-01'}
    const {rerender}=render(view(workbench({verification})))
    expect(screen.getByText(/Na fila/)).toBeTruthy()
    fireEvent.click(screen.getByText('Verificações'))
    expect(await screen.findByText('Tipos')).toBeTruthy()
    rerender(view(workbench({verification:{...verification,status:'failed',jobs:[{name:'Tipos',id:1,status:'completed',conclusion:'failure',output:{summary:'error TS1234'}}]}})))
    expect(await screen.findByText('error TS1234')).toBeTruthy()
    rerender(view(workbench({stage:'preview',runState:'idle',verification:{...verification,status:'failed',dispatch:{phase:'rejected',ref:'main',revision:'abc',at:'2026-01-01'}}})))
    expect(await screen.findByRole('button',{name:'Tentar disparo novamente'})).toBeTruthy()
    rerender(view(workbench({stage:'building',runState:'failed',verification:{...verification,status:'failed',kind:'infrastructure',runId:8,runAttempt:1}})))
    expect(await screen.findByRole('button',{name:'Reexecutar jobs com falha'})).toBeTruthy()
    rerender(view(workbench({verification:{...verification,id:'two',sha:'b'.repeat(40),status:'running'}})))
    expect(screen.getByText('bbbbbbb')).toBeTruthy()
    expect(screen.queryByText('error TS1234')).toBeNull()
  })
  it('sem faixa de pedidos abaixo da saída: pedido novo abre a folha "Pedidos do agente" (um cartão só)', () => {
    mockCompact(true)
    const { rerender } = render(view(workbench()))
    act(() => rerender(view(workbench({ pendingPermissions: [permission] }))))
    // O cartão existe uma vez só (na folha), não também na faixa abaixo da saída.
    expect(screen.getAllByRole('alertdialog', { name: 'Pedido de permissão do agente', hidden: true })).toHaveLength(1)
    const requests = within(screen.getByRole('dialog', { name: 'Pedidos do agente' }))
    fireEvent.click(requests.getByRole('button', { name: 'Aprovar uma vez' }))
    expect(mocks.replyPermission).toHaveBeenCalledWith({ requestId: 'p1', decision: 'once' })
  })

  it('"Excluir mesa" da folha "Mais ações" abre a confirmação com a central da mesa', () => {
    mockCompact(true)
    render(view(workbench({ stage: 'plan_review', runState: 'idle' })))
    fireEvent.click(within(screen.getByTestId('mobile-action-dock')).getByRole('button', { name: 'Mais ações' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Mais ações' })).getByRole('button', { name: 'Excluir mesa' }))
    expect(screen.getByText(/conforme as configurações da central de opex/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Excluir mesa' }))
    expect(mocks.remove).toHaveBeenCalledTimes(1)
  })

  it('desktop: os pedidos continuam na faixa abaixo da saída, sem dock nem folha', () => {
    mockCompact(false)
    render(view(workbench({ pendingPermissions: [permission] })))
    expect(screen.getByRole('alertdialog', { name: 'Pedido de permissão do agente' })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Pedidos do agente' })).toBeNull()
    expect(screen.queryByTestId('mobile-action-dock')).toBeNull()
  })
})
