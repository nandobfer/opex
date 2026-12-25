// MONGODB_URI dummy: satisfaz o guard no topo de src/lib/db/connection.ts (que lança
// se a variável não existir) quando a cadeia de imports de um teste alcança o módulo
// de DB. Os testes que exercitam o banco fazem vi.mock('@/lib/db'), então nada conecta
// de fato — este valor só destrava o carregamento do módulo. ??= respeita um valor real
// já exportado pelo ambiente (CI/dev).
process.env.MONGODB_URI ??= 'mongodb://localhost:27017/opex-test'

// A configuração das integrações (`@nandobfer/integracoes`) vem do banco com fallback para o `.env`.
// Nos testes, a central não tem configuração salva — todos os consumidores leem `process.env` e os
// padrões dos campos, e nada tenta conectar ao Mongo (ver `src/lib/integrations/runtime.ts`).
process.env.OPEX_INTEGRATIONS_STORE ??= 'memory'

// "Endereço da prévia" padrão das centrais (`defaultPreviewHost`): o host público do próprio Opex. Nos testes é um
// IP de servidor fictício (nunca localhost: a central recusa loopback). ??= respeita um valor real do ambiente.
process.env.NEXT_PUBLIC_APP_URL ??= 'http://192.168.0.64:3100'

// O runtime da central é criado pelo `src/lib/integrations/runtime.ts` (no app, o `instrumentation.ts`
// o importa no boot). Num teste que alcança o servidor da biblioteca, ele é ligado antes de cada caso —
// por import dinâmico, depois dos `vi.mock` do arquivo, que então valem para as dependências injetadas.
beforeEach(async () => {
  const marks = globalThis as Record<symbol, unknown>
  if (!marks[Symbol.for('@nandobfer/integracoes/server-loaded')] || marks[Symbol.for('@nandobfer/integracoes/server-runtime')]) return
  await import('@/lib/integrations/runtime').catch(() => undefined)
})


// Agente Adversário: o fluxo da mesa consulta a configuração (banco) ao fim de toda implementação e ao
// montar a mesa. Nos testes ele fica de fora por padrão; os testes do adversário redefinem este mock.
vi.mock('@/features/adversarial-agent/server/workflow-hook', () => ({
  adversaryApplies: vi.fn(async () => false),
  adversaryAgent: vi.fn(async () => null),
  runAdversaryRound: vi.fn(),
  prepareUserFix: vi.fn(),
  recordRerun: vi.fn(),
  recordSkip: vi.fn(),
  restoreAwaiting: vi.fn(),
  failOrphanReviews: vi.fn(async () => undefined),
  removeWorkbenchReviewSessions: vi.fn(async () => undefined),
  // Agente Mentor (OPE-165): aprende só na conclusão da mesa; inativo por padrão.
  mentorOnDone: vi.fn(async () => null),
}))

// Guia da entrega (OPE-282): fora dos testes da mesa por padrão (leria o git do host pelo OpenCode).
vi.mock('@/features/delivery-guide/server/workflow-hook', () => ({
  ensureDeliveryGuide: vi.fn(async () => undefined),
  checkDeliveryGuide: vi.fn(async () => undefined),
  cleanupDeliveryGuides: vi.fn(async () => undefined),
}))

// Versão do código que a prévia executa (OPE-285): lida no host. Os testes dela restauram o módulo real.
vi.mock('@/features/agentic/server/preview-version', () => ({ readBuiltVersion: vi.fn(async () => null) }))

// Limpeza dos jobs de build no host (OPE-285): grava num registro próprio. Os testes dela usam `vi.unmock`.
vi.mock('@/features/agentic/server/build-job-cleanup', () => ({
  holdBuildJob: vi.fn(async () => undefined),
  releaseBuildJob: vi.fn(async () => true),
  processPendingBuildJobs: vi.fn(async () => 0),
}))

// Agente Arquiteto: paralelo à mesa (plano pronto, aprovação, exclusão e DTO). Fica de fora por padrão; os
// testes do arquiteto redefinem este mock.
vi.mock('@/features/architect-agent/server/workflow-hook', () => ({
  onPlanApproved: vi.fn(async () => undefined),
  onPlanReady: vi.fn(async () => undefined),
  cleanupWorkbenchDiagrams: vi.fn(async () => undefined),
  workbenchArchitect: vi.fn(async () => ({ applies: false, planVersion: null })),
}))

// Agente Sentinela (OPE-232): triagem do plano e conferência de desvios. Fica de fora por padrão (o fluxo da mesa
// segue idêntico ao anterior); os testes do Sentinela redefinem este mock.
vi.mock('@/features/sentinel-agent/server/workflow-hook', () => ({
  sentinelApplies: vi.fn(async () => false),
  sentinelExecutionFor: vi.fn(async () => ({ status: 'off' })),
  sentinelExecutionsFor: vi.fn(async () => ({ triage: false, review: false })),
  runPlanTriage: vi.fn(),
  runDeviationReview: vi.fn(),
  approveDeviations: vi.fn(),
  failOrphanEvaluations: vi.fn(async () => undefined),
  humanReviewFor: vi.fn(async () => []),
  humanReviewPrSection: vi.fn(() => ''),
  modelSwitchNotice: vi.fn(() => ''),
  implementBlockFor: vi.fn(async () => null),
  prepareApply: vi.fn(),
  prepareReplan: vi.fn(),
  restoreReview: vi.fn(async () => undefined),
  restoreTriage: vi.fn(async () => undefined),
  restoreForCancelledWait: vi.fn(async () => undefined),
  clearPendingDecisions: vi.fn(async () => undefined),
  workbenchSentinelSummary: vi.fn(async (_id: string, executions: { triage: boolean; review: boolean }) => ({ applies: executions.triage || executions.review, executions, triage: null, review: null })),
}))

// Épicos (OPE-272): sem épicos por padrão — o portão libera, nenhuma entrega é registrada e as coleções ficam em
// memória. Os testes dos épicos usam o portão e as entregas reais (`vi.unmock`).
vi.mock('@/lib/db/models/Epic', async () => {
  const { memoryModel } = await import('./helpers/memory-model')
  return { Epic: memoryModel(), TaskDependency: memoryModel(), TaskDelivery: memoryModel(), TaskRelationSync: memoryModel(), EpicOperation: memoryModel(), EpicLock: memoryModel() }
})
// Agente Prognóstico (OPE-278): o grafo e a execução dos épicos consultam as propostas; sem análises por padrão.
vi.mock('@/lib/db/models/Prognostic', async () => (await import('./helpers/prognostic')).prognosticModels())
// Acompanhamento contínuo (OPE-279): nenhum épico acompanhado por padrão; as coleções ficam em memória.
vi.mock('@/lib/db/models/PrognosticMonitor', async () => (await import('./helpers/prognostic')).monitorModels())
// Execução dos épicos (OPE-274): encaminhamentos em memória e motor desligado; os testes dela usam o real (`vi.unmock`).
vi.mock('@/lib/db/models/EpicExecution', async () => {
  const { memoryModel } = await import('./helpers/memory-model')
  return { EpicDispatch: memoryModel(), EpicExecutionMetric: memoryModel(), EpicHoldLedger: memoryModel(), EpicHoldObservation: memoryModel() }
})
vi.mock('@/features/epics/server/execution/reconcile', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  const idle = () => vi.fn(async () => undefined)
  return { ...actual, reconcileEpicExecution: idle(), reconcileEpics: idle(), reconcileTaskEpic: idle(), reconcileRunningEpics: idle(), reconcileEpicsLater: vi.fn() }
})
vi.mock('@/features/epics/server/gate', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, isEpicRoot: vi.fn(async () => false), assertNotEpicRoot: vi.fn(async () => undefined), assertTaskStartable: vi.fn(async () => undefined), withStartableTask: vi.fn(async (_taskId: string, create: () => Promise<unknown>) => create()) }
})
vi.mock('@/features/epics/server/deliveries', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, recordWorkbenchMerge: vi.fn(async () => undefined) }
})
// O Framer Motion usa as animações nativas do happy-dom: quando um componente desmonta no meio
// da animação, o cancelamento rejeita uma promise fora do teste ("AbortError: The animation
// was canceled.") e o Vitest derruba o run inteiro. `skipAnimations` faz o motion ir direto ao
// estado final, sem criar `Animation` do DOM — e deixa os testes de UI mais rápidos.
// O import fica restrito aos ambientes de DOM: testes de node não pagam esse grafo.
if (typeof window !== 'undefined') {
  const { MotionGlobalConfig } = await import('framer-motion')
  MotionGlobalConfig.skipAnimations = true
}

// Silencia console durante os testes — use DEBUG=1 para ver logs
if (!process.env.DEBUG) {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
}

// Polyfill de localStorage/sessionStorage para os ambientes de DOM (happy-dom/jsdom), que
// expõem `window` mas podem não ter `window.localStorage` funcional (o jsdom exige a flag
// --localstorage-file do Node). Componentes que usam `window.localStorage` dependem disso. Redefine quando ausente
// ou incompleto, preservando uma implementação real e funcional do ambiente.
const storageUsable = (value: unknown): value is Storage =>
  typeof value === 'object' && value !== null && typeof (value as Storage).getItem === 'function' && typeof (value as Storage).clear === 'function'

if (typeof window !== 'undefined' && !storageUsable(window.localStorage)) {
  const createMemoryStorage = (): Storage => {
    const store = new Map<string, string>()
    return {
      get length() {
        return store.size
      },
      clear: () => store.clear(),
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      removeItem: (key: string) => {
        store.delete(key)
      },
      setItem: (key: string, value: string) => {
        store.set(key, String(value))
      },
    } as Storage
  }

  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: createMemoryStorage(),
  })
  if (!storageUsable(window.sessionStorage)) {
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      value: createMemoryStorage(),
    })
  }
}

// O DOM de teste pode não ter ResizeObserver; componentes Radix (ex.: Slider) o usam para medir o polegar.
if (typeof window !== 'undefined' && !('ResizeObserver' in window)) {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(window, 'ResizeObserver', { configurable: true, value: ResizeObserverStub })
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: ResizeObserverStub })
}
