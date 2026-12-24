/** Mocks do servidor da observabilidade. Importe este arquivo antes dos módulos testados. */
import { vi } from 'vitest'

const calls = vi.hoisted(() => ({
  publish: vi.fn(async (..._args: unknown[]) => undefined),
  audit: vi.fn(async (..._args: unknown[]) => undefined),
  log: vi.fn(),
  session: null as { kind: string } | null,
}))
export { calls }

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(async () => undefined), recordAudit: calls.audit, AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/audit/record', () => ({ recordAudit: calls.audit }))
vi.mock('@/lib/db/models/Observability', async (original) => {
  const { db, observabilityModels, throughMongoose } = await import('./observability')
  const { ObservabilityHour } = await original<typeof import('@/lib/db/models/Observability')>()
  throughMongoose(ObservabilityHour, db.hours)
  return observabilityModels()
})
vi.mock('@/lib/db/models/Telemetry', async () => {
  const { db } = await import('./observability')
  return { TelemetryRollup: db.rollups, TelemetryFlush: db.flushes, TelemetryLoss: db.losses, TelemetryRelease: db.telemetryReleases }
})
vi.mock('@/lib/db/models/DevTask', async () => ({ DevTask: (await import('./observability')).db.tasks }))
vi.mock('@/lib/db/models/Epic', async () => ({ TaskDelivery: (await import('./observability')).db.deliveries }))
vi.mock('@/lib/db/models/Agentic', async () => {
  const { db } = await import('./observability')
  return { AgenticWorkbench: db.workbenches, AgenticCentral: db.centrals }
})
vi.mock('@/lib/db/models/Project', async () => ({ Project: (await import('./observability')).db.repos }))
vi.mock('@/features/github/server/lookups', () => ({ listGithubRepos: async () => [{ fullName: 'nandobfer/Publico' }] }))
vi.mock('@/features/environments/server/models', async () => {
  const { db } = await import('./observability')
  return { Environment: db.environments, EnvironmentDeploy: db.deploys }
})
vi.mock('@/features/github/client', async () => {
  class GithubError extends Error {}
  const { github } = await import('./observability')
  return { GithubError, githubGetWithPublicFallback: github.get }
})
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({ prometheusUrl: 'http://prometheus:9090' }) }))
vi.mock('@nandobfer/integracoes/telemetria/integration/server', async (original) => {
  const { prometheus, umami } = await import('./observability')
  return { ...(await original<Record<string, unknown>>()), prometheusReader: () => prometheus.reader(), umamiReader: umami.reader, umamiAccessOf: () => ({}) }
})
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: calls.publish }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'dono' }) }))
vi.mock('@/lib/logger', () => {
  const log = { info: calls.log, warn: calls.log, error: calls.log, debug: calls.log }
  return { logger: log, loggerFor: () => log, logApiError: calls.log, logApiOccurrence: calls.log }
})
vi.mock('@/features/auth/server/context', () => ({
  requireAdminSession: async () => {
    const { DomainError } = await import('@nandobfer/integracoes')
    if (calls.session?.kind !== 'admin') throw new DomainError(401, 'Sem acesso', 'UNAUTHORIZED')
  },
}))
