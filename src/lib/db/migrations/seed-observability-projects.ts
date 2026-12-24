import { Environment } from "@/features/environments/server/models"
import type { MetricCounter, MetricGroup } from "@/features/observability/metric-types"
import { ObservabilityProject, ObservabilityState, type IObservabilityProject } from "@/lib/db/models/Observability"
import { SEED_FEATURES, SEED_METRICS, SEED_PROJECTS, type SeedCounter, type SeedGroup, type SeedProject } from "./seed-observability-projects.data"

/**
 * OPE-283: leva para o banco os projetos e mapeamentos que ficavam no código. Só cria: repetir não duplica nem desfaz uma edição
 * do dono. Não usa rede: o site vem da última verificação guardada ou, sem ela, fica o domínio para a rotina procurar.
 */

const counter = ({ metric, outcomeLabel, outcomes, outcome }: SeedCounter): MetricCounter => ({
    metric,
    outcomeLabel: outcomeLabel ?? null,
    outcomes: Object.entries(outcomes ?? {}).map(([value, meaning]) => ({ value, outcome: meaning })),
    outcome: outcome ?? null,
})

const group = (seed: SeedGroup): MetricGroup => ({
    id: seed.id,
    layer: seed.layer,
    operationLabel: seed.operationLabel ?? null,
    single: seed.single ?? null,
    total: counter(seed.total),
    failures: seed.failures ? counter(seed.failures) : null,
    histogram: seed.histogram ?? null,
    limits: seed.limits ? [...seed.limits] : null,
    durationSum: seed.durationSum ?? null,
})

function projectOf(seed: SeedProject, environmentId: string | null, websiteId: string | null, now: Date): Omit<IObservabilityProject, "_id"> {
    const groups = SEED_METRICS[seed.id] ?? []
    const operations = groups.flatMap((item) => Object.entries(item.operations).map(([value, [feature, label]]) => ({ operation: `${item.id}.${value}`, feature, label })))
    return {
        name: seed.name,
        website: websiteId ? { id: websiteId, name: seed.name, domain: seed.domain } : null,
        websiteHint: websiteId ? null : seed.domain,
        environmentId,
        environmentSince: null,
        repository: seed.repository,
        mappings: [{ effectiveFrom: null, groups: groups.map(group), at: now, by: "migration" }],
        operations,
        features: [...new Set([...operations.map(({ feature }) => feature), "other"])].map((id) => ({ id, label: SEED_FEATURES[id] ?? id })),
        sdk: null,
        pauses: [],
        archivedAt: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
        updatedBy: { id: "migration", name: "Migração", via: "migration" },
    }
}

export async function seedObservabilityProjects(now = new Date()): Promise<number> {
    const [environments, states] = await Promise.all([
        Environment.find({ slug: { $in: SEED_PROJECTS.map(({ environment }) => environment) } }).select({ slug: 1 }).lean<{ _id: unknown; slug: string }[]>(),
        ObservabilityState.find({ environment: "production" }).select({ project: 1, umami: 1 }).lean<{ project: string; umami?: { websiteId?: string | null } | null }[]>(),
    ])
    const result = await ObservabilityProject.bulkWrite(
        SEED_PROJECTS.map((seed) => {
            const environment = environments.find(({ slug }) => slug === seed.environment)
            const websiteId = states.find(({ project }) => project === seed.id)?.umami?.websiteId ?? null
            return { updateOne: { filter: { _id: seed.id }, update: { $setOnInsert: projectOf(seed, environment ? String(environment._id) : null, websiteId, now) }, upsert: true } }
        }),
        { ordered: false, throwOnValidationError: true },
    )
    return result.upsertedCount
}
