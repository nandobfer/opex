import '../../../helpers/observability-mocks'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runObservabilityRollup } from '@/features/observability/server/consolidate'
import { updateObservabilityProject } from '@/features/observability/server/registry-write'
import { seedObservabilityProjects } from '@/lib/db/migrations/seed-observability-projects'
import type { ObservabilityProject } from '@/lib/db/models/Observability'
import { DAY, db, HOUR, projectDoc, prometheus, resetObservability, umami } from '../../../helpers/observability'

/** Migração da OPE-283: os projetos que ficavam no código passam para o banco, sem rede. */

const NOW = Date.parse('2026-12-24T12:10:00Z')

beforeEach(() => {
  resetObservability()
  db.projects.docs.length = 0
  prometheus.failure = umami.failure = new Error('sem rede')
})

describe('seedObservabilityProjects', () => {
  it('cria os oito projetos, com o Monnalisa em monnalisa.com.br, o site já conhecido e o ambiente', async () => {
    db.states.docs.push({ _id: 'zaturno|production', project: 'zaturno', environment: 'production', umami: { state: 'ok', websiteId: 'site-z' } })
    db.environments.docs.push({ _id: 'env-z', slug: 'zaturno', name: 'Zaturno' })
    expect(await seedObservabilityProjects(new Date(NOW))).toBe(8)
    expect(db.projects.docs.map(({ _id }) => _id).sort()).toEqual(['dndicas', 'engramind', 'fomia', 'grimfight', 'monnalisa', 'opex', 'portfolio', 'zaturno'])
    expect(projectDoc('monnalisa')).toMatchObject({ website: null, websiteHint: 'monnalisa.com.br' })
    expect(projectDoc('zaturno')).toMatchObject({ website: { id: 'site-z' }, environmentId: 'env-z', version: 1 })
    expect(projectDoc('opex').mappings).toMatchObject([{ effectiveFrom: null, groups: [{ id: 'api', operationLabel: 'operation' }] }])
  })

  it('repetir não duplica nem desfaz a edição do dono', async () => {
    await seedObservabilityProjects(new Date(NOW))
    await updateObservabilityProject('fomia', { version: 1, name: 'Fomia 2', repository: null }, { id: 'dono', name: 'Dono', via: 'screen' })
    expect(await seedObservabilityProjects(new Date(NOW))).toBe(0)
    expect(db.projects.docs).toHaveLength(8)
    expect(projectDoc('fomia')).toMatchObject({ name: 'Fomia 2', repository: null, version: 2 })
  })

  it('não mexe em horas, versões, vínculos nem concessões', async () => {
    prometheus.failure = umami.failure = null
    prometheus.oldest = NOW - 2 * DAY
    await seedObservabilityProjects(new Date(NOW))
    prometheus.request(NOW - 3 * HOUR, { times: 4 })
    await runObservabilityRollup(new Date(NOW))
    db.links.docs.push({ _id: 'l' })
    db.grants.docs.push({ _id: 'g' })
    const { projects: _projects, ...others } = db
    const before = structuredClone(Object.values(others).map(({ docs }) => docs))
    await seedObservabilityProjects(new Date(NOW))
    expect(Object.values(others).map(({ docs }) => docs)).toEqual(before)
    expect(db.hours.docs.length).toBeGreaterThan(0)
  })

  it('todo documento passa pelo schema real', async () => {
    await seedObservabilityProjects(new Date(NOW))
    const { ObservabilityProject: Real } = await vi.importActual<{ ObservabilityProject: typeof ObservabilityProject }>('@/lib/db/models/Observability')
    for (const doc of db.projects.docs) expect(new Real(doc).validateSync()).toBeUndefined()
  })
})
