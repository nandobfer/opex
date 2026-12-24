import { Environment } from "@/features/environments/server/models"
import { dbConnect } from "@/lib/db"
import { TelemetryProject, TelemetryRelease, TelemetrySource, type ITelemetryProject, type ITelemetryRelease, type ITelemetrySource } from "@/lib/db/models/Telemetry"
import { telemetryEnvironment } from "@/lib/telemetry/production"
import { COVERAGE_DAYS, TELEMETRY_PROJECTS } from "../constants"
import type { TelemetryCoverageDto, TelemetryProjectDto } from "../types"
import { iso } from "./sources"

interface DeployedEnvironment {
    slug: string
    deployedVersion?: string | null
    deployedCommit?: string | null
}

/** Cadastro, instrumentação e coleta efetiva de cada projeto. Cadastro não comprova coleta. */
export async function getTelemetryCoverage(): Promise<TelemetryCoverageDto> {
    await dbConnect()
    const current = telemetryEnvironment()
    const [saved, sources, environments, release] = await Promise.all([
        TelemetryProject.find({}).lean<ITelemetryProject[]>(),
        TelemetrySource.find({ _id: { $in: [`${current}|prometheus`, `${current}|umami`] } }).lean<ITelemetrySource[]>(),
        Environment.find({ slug: { $in: TELEMETRY_PROJECTS.map(({ environment }) => environment) } })
            .select({ slug: 1, deployedVersion: 1, deployedCommit: 1 })
            .lean<DeployedEnvironment[]>(),
        // O deploy do Opex sai pelo GitHub Actions, sem registro em Ambientes: vale a versão que iniciou por último.
        TelemetryRelease.findOne({ environment: "production" }).sort({ lastStartedAt: -1 }).lean<ITelemetryRelease | null>(),
    ])
    const projects = TELEMETRY_PROJECTS.map((definition): TelemetryProjectDto => {
        const { prometheus, umami } = saved.find(({ _id }) => _id === definition.id) ?? {}
        const deployed = environments.find(({ slug }) => slug === definition.environment)
        const own = definition.id === "opex" ? release : null
        return {
            id: definition.id,
            name: definition.name,
            prometheus: prometheus ? { up: prometheus.up, lastScrapeAt: iso(prometheus.lastScrapeAt), checkedAt: iso(prometheus.checkedAt)!, sdk: prometheus.sdk, enabled: prometheus.enabled } : null,
            umami: umami ? { domain: umami.domain, pageviews: umami.pageviews, events: umami.events.reduce((total, { count }) => total + count, 0), checkedAt: iso(umami.checkedAt)! } : null,
            version: own?.version ?? deployed?.deployedVersion ?? null,
            commit: own?.commit ?? deployed?.deployedCommit ?? null,
        }
    })
    const checked = (["prometheus", "umami"] as const).map((id) => {
        const source = sources.find(({ _id }) => _id === `${current}|${id}`)
        return { id, state: !source ? ("unchecked" as const) : source.state === "ok" ? ("receiving" as const) : source.state, message: source?.message ?? null, checkedAt: iso(source?.checkedAt) }
    })
    return { days: COVERAGE_DAYS, checkedAt: checked.map(({ checkedAt }) => checkedAt).sort().at(-1) ?? null, sources: checked, projects }
}
