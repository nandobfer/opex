/** @vitest-environment happy-dom */

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * Página da tarefa no celular (OPE-284). O happy-dom não calcula leiaute, então a regressão olha o que impede a coluna de
 * crescer com o conteúdo: a grade limitada (`minmax(0, 1fr)`), igual no skeleton, e a lateral com `min-w-0`.
 */

const state = vi.hoisted(() => ({ query: {} as Record<string, unknown> }))
const Stub = vi.hoisted(() => () => null)

vi.mock('framer-motion', async () => (await import('../../helpers/framer-motion')).framerMotionMock())
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/features/plugins/hooks/usePlugins', async () => (await import('../../helpers/plugins')).pluginHooksMock())
vi.mock('@/features/plugins/client/PluginContribution', async () => (await import('../../helpers/plugins')).pluginContributionMock())
vi.mock('@/components/ui/markdown', () => ({ Markdown: Stub }))
vi.mock('@/features/github/components/RepoIndexProvider', () => ({ useRepoIndex: () => new Map(), repoLabelOption: (repo: string) => ({ repo }) }))
vi.mock('@/features/github/components/shared', () => ({ GithubRepoLabel: Stub, IssueIconButton: Stub }))
vi.mock('@/features/tasks/hooks/useTaskBoard', () => ({ useTaskBoard: () => ({ columns: [] }) }))
vi.mock('@/features/tasks/hooks/useTaskMoveFlow', () => ({ useTaskMoveFlow: () => ({ movingId: null, move: vi.fn() }) }))
vi.mock('@/features/tasks/hooks/useTasks', () => ({
  useTaskDetail: () => state.query,
  useTaskList: () => ({ data: { tasks: [] } }),
  useTaskOptions: () => ({ data: { projects: [] } }),
  useTasksRealtime: () => {},
  useUpdateTask: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteTask: () => ({ mutateAsync: vi.fn() }),
  useAddComment: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/tasks/attachments/hooks', () => ({ useOwnerAttachmentClient: () => ({}), useTaskDescriptionUploads: () => ({ media: {}, active: 0 }) }))
vi.mock('@/features/tasks/attachments/components/TaskAttachmentsTab', () => ({ TaskAttachmentsTab: Stub }))
vi.mock('@/features/tasks/components/TaskColumnMenu', () => ({ TaskColumnMenu: Stub }))
vi.mock('@/features/tasks/components/TaskPriorityMenu', () => ({ TaskPriorityMenu: Stub }))
vi.mock('@/features/tasks/components/detail/TaskEditForm', () => ({ TaskEditForm: Stub }))
vi.mock('@/features/tasks/components/detail/TaskClientCard', () => ({ TaskClientCard: Stub }))
vi.mock('@/features/tasks/components/detail/TaskEstimateCard', () => ({ TaskEstimateCard: Stub }))
vi.mock('@/features/epics/hooks/useTaskDependencies', () => ({ useTaskDependencies: () => ({ data: { blockers: [] } }) }))
vi.mock('@/features/epics/components/detail/EpicPanel', () => ({ EpicPanel: Stub }))
vi.mock('@/features/epics/components/detail/TaskDependenciesCard', () => ({ TaskDependenciesCard: Stub }))
vi.mock('@/features/observability/components/ReturnLink', () => ({ ReturnLink: Stub }))
vi.mock('@/features/observability/components/TaskObservabilityTab', () => ({ TaskObservabilityTab: Stub }))
vi.mock('@/features/time/components/TimerIndicator', () => ({ TimerIndicator: Stub }))
vi.mock('@/features/ai/components/task-summary/TaskSummaryButton', () => ({ TaskSummaryButton: Stub }))
vi.mock('@/features/refinement/components/RefineTaskButton', () => ({ RefineTaskButton: Stub }))
vi.mock('@/features/refinement/components/RefinementPanel', () => ({ RefinementPanel: Stub }))
vi.mock('@/features/agentic/components/WorkbenchButton', () => ({ WorkbenchButton: Stub }))
vi.mock('@/features/orcamentos/portal/hooks', () => ({
  useClienteTask: () => state.query,
  useClienteOptions: () => ({ data: { projects: [] } }),
  useClienteRealtime: () => {},
  useSetClienteTaskPriority: () => ({ mutate: vi.fn(), isPending: false }),
}))

import { ClienteTaskDetailPage } from '@/features/orcamentos/portal/ClienteTaskDetailPage'
import { TASK_DETAIL_GRID } from '@/features/tasks/components/detail/task-detail-layout'
import { TaskDetailPage } from '@/features/tasks/components/detail/TaskDetailPage'

const task = {
  id: 't1', code: 'OPE-1', title: 'Tarefa', summary: null, taskType: 'feature', priority: 'medium', archived: false, tags: [],
  project: { id: 'p1', name: 'o/app', repo: 'o/app', sigla: 'OPE' }, description: 'Corpo', technicalSpec: null, comments: [], history: [], timeLogs: [],
  totalTimeLogged: 0, attachmentsCount: 0, estimate: null, createdAt: null, updatedAt: null,
}
const query = (patch: Record<string, unknown>) => ({ isLoading: false, isError: false, isFetching: false, error: null, data: undefined, refetch: vi.fn(), ...patch })

afterEach(cleanup)

it('a coluna do celular e a do conteúdo no desktop não crescem com o texto', () => {
  const classes = TASK_DETAIL_GRID.split(' ')
  expect(classes).toContain('grid-cols-1')
  expect(classes).toContain('lg:grid-cols-[minmax(0,1fr)_320px]')
})

describe.each([
  ['dono', TaskDetailPage],
  ['portal', ClienteTaskDetailPage],
])('página da tarefa (%s)', (_, Page) => {
  it('conteúdo e lateral ficam dentro da grade limitada', () => {
    state.query = query({ data: task })
    render(<Page id="t1" />)
    const aside = screen.getByRole('complementary')
    expect(aside.classList.contains('min-w-0')).toBe(true)
    const grid = aside.parentElement!
    expect([...grid.classList]).toEqual(expect.arrayContaining(TASK_DETAIL_GRID.split(' ')))
    expect(grid.firstElementChild?.classList.contains('min-w-0')).toBe(true)
    expect(grid.firstElementChild?.contains(screen.getByRole('tablist'))).toBe(true)
  })

  it('o skeleton usa a mesma grade', () => {
    state.query = query({ isLoading: true })
    render(<Page id="t1" />)
    expect(screen.getByLabelText('Carregando tarefa').className).toBe(TASK_DETAIL_GRID)
  })
})
