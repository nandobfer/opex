import { Environment } from "@/features/environments/server/models"
import { ObservabilityProject, ObservabilityState } from "@/lib/db/models/Observability"
import { SEED_PROJECTS, seedProjectOf } from "./seed-observability-projects.data"

/**
 * OPE-283: leva para o banco os projetos e mapeamentos que ficavam no código. Só cria: repetir não duplica nem desfaz uma edição
 * do dono. Não usa rede: o site vem da última verificação guardada ou, sem ela, fica o domínio para a rotina procurar.
 */

export async function seedObservabilityProjects(now = new Date()): Promise<number> {
    const [environments, states] = await Promise.all([
        Environment.find({ slug: { $in: SEED_PROJECTS.map(({ environment }) => environment) } }).select({ slug: 1 }).lean<{ _id: unknown; slug: string }[]>(),
        ObservabilityState.find({ environment: "production" }).select({ project: 1, umami: 1 }).lean<{ project: string; umami?: { websiteId?: string | null } | null }[]>(),
    ])
    const result = await ObservabilityProject.bulkWrite(
        SEED_PROJECTS.map((seed) => {
            const environment = environments.find(({ slug }) => slug === seed.environment)
            const websiteId = states.find(({ project }) => project === seed.id)?.umami?.websiteId ?? null
            return { updateOne: { filter: { _id: seed.id }, update: { $setOnInsert: seedProjectOf(seed, environment ? String(environment._id) : null, websiteId, now) }, upsert: true } }
        }),
        { ordered: false, throwOnValidationError: true },
    )
    return result.upsertedCount
}
