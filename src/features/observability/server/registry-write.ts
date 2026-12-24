import { TelemetrySourceError } from "@nandobfer/integracoes/telemetria/integration/server"
import { Environment } from "@/features/environments/server/models"
import { DomainError } from "@/lib/api/route"
import { recordAudit } from "@/lib/audit/record"
import { dbConnect } from "@/lib/db"
import { ObservabilityDiff, ObservabilityProject, ObservabilityRelease, ObservabilityState, type IObservabilityProject, type ProjectChangeVia } from "@/lib/db/models/Observability"
import { isPreviewInstance } from "@/lib/instance"
import { publishAppEvent } from "@/lib/pusher/channels"
import { telemetry } from "@/lib/telemetry/server"
import { OBSERVABILITY_UPDATED_EVENT, OPEX_PROJECT, PANEL_FEATURE } from "../constants"
import { groupOf, newGroupId, resolveGroups } from "../logic/groups"
import { mappingAt, sameGroups, withMapping } from "../logic/mapping"
import { MAX_FEATURE_ID, OTHER_FEATURE, SDK_GROUP, type MetricGroup } from "../metric-types"
import type { CreateObservabilityProjectValues, MetricGroupOutput, UpdateObservabilityProjectValues } from "../project-schemas"
import type { ObservabilityProjectDetailDto, ProjectIssue } from "../types"
import { discoverMetrics, listTargets, listWebsites } from "./metric-discovery"
import { ObservedProject, requireObservedProject } from "./registry"
import { stateId, websiteSignal } from "./signals"

/** Gravação do cadastro (OPE-283). A tela, os agentes e o MCP do dono passam por aqui, com as mesmas recusas. */

export interface ProjectActor {
    id: string
    name: string
    via: Exclude<ProjectChangeVia, "migration">
}

export const PREVIEW_LOCK = "Mapeamentos não podem ser alterados na prévia: ela usa o banco da produção. Altere no Opex publicado."

const conflict = () => new DomainError(409, "O projeto foi alterado em outro lugar. Leia de novo antes de salvar.", "VERSION_CONFLICT")
const invalid = (issues: ProjectIssue[]) => new DomainError(400, issues.length === 1 ? issues[0].message : `${issues[0].message} (e mais ${issues.length - 1})`, "INVALID_PROJECT", issues)
const unavailable = (what: string, error: TelemetrySourceError) => new DomainError(503, `${what}: ${error.message}`, "SOURCE_UNAVAILABLE")

const usedIds = (doc: Pick<IObservabilityProject, "mappings" | "operations">) => new Set([SDK_GROUP, ...doc.mappings.flatMap(({ groups }) => groups.map(({ id }) => id)), ...doc.operations.map(({ operation }) => operation.slice(0, operation.indexOf(".")))])

/** Última forma de cada grupo que o projeto já teve. */
function lastGroup(observed: ObservedProject | null, id: string | null): MetricGroup | null {
    if (!observed || !id) return null
    return observed.groups.find((group) => group.id === id) ?? observed.doc.mappings.flatMap(({ groups }) => groups).findLast((group) => group.id === id) ?? null
}

/** Ids dos grupos na ordem do pedido e a forma anterior de cada um. */
export function identifyGroups(inputs: readonly MetricGroupOutput[], observed: ObservedProject | null) {
    const used = usedIds(observed?.doc ?? { mappings: [], operations: [] })
    const previous = inputs.map(({ id }) => lastGroup(observed, id))
    const unknown = inputs.flatMap(({ id }, index): ProjectIssue[] => (id && !previous[index] ? [{ path: ["groups", index, "id"], message: `O grupo ${id} não existe neste projeto. Para um grupo novo, não informe o id` }] : []))
    return { ids: inputs.map(({ id, layer }) => id ?? newGroupId(layer, used)), previous, unknown }
}

const withoutLimits = (groups: readonly MetricGroup[]) => groups.map((group) => ({ ...group, limits: null }))

async function resolveMapping(project: string, inputs: readonly MetricGroupOutput[], observed: ObservedProject | null): Promise<{ groups: MetricGroup[]; ids: string[] }> {
    const { ids, previous, unknown } = identifyGroups(inputs, observed)
    if (unknown.length > 0) throw invalid(unknown)
    const current = observed?.groups ?? []
    const same = observed !== null && sameGroups(withoutLimits(current), withoutLimits(inputs.map((input, index) => groupOf(input, ids[index], null))))
    if (inputs.length === 0 && same) return { groups: current, ids }
    if (observed && isPreviewInstance()) {
        if (same) return { groups: current, ids }
        throw new DomainError(409, PREVIEW_LOCK, "PREVIEW_LOCKED")
    }
    if (inputs.length === 0) return { groups: [], ids }
    try {
        const { metrics } = await discoverMetrics(project)
        const { groups, issues } = resolveGroups(inputs, ids, previous, metrics)
        if (issues.length > 0) throw invalid(issues)
        return { groups, ids }
    } catch (error) {
        if (!(error instanceof TelemetrySourceError)) throw error
        // Sem a fonte, o que não mudou continua valendo e o resto do cadastro pode ser salvo.
        if (same) return { groups: current, ids }
        throw unavailable("Não dá para conferir as métricas agora, então o mapeamento não foi salvo", error)
    }
}

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()

/** Troca os nomes dos grupos informados e mantém os dos outros, inclusive os de grupos removidos: o histórico deles continua legível. */
export function applyNames(doc: Pick<IObservabilityProject, "operations" | "features">, entries: readonly { group: string; names: readonly { value: string; label: string; feature: string }[] }[]): Pick<IObservabilityProject, "operations" | "features"> {
    const replaced = new Set(entries.map(({ group }) => group))
    const features = [...doc.features]
    const featureId = (label: string) => {
        const known = features.find((item) => plain(item.label) === plain(label))
        if (known) {
            known.label = label
            return known.id
        }
        const base = plain(label).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, MAX_FEATURE_ID) || "grupo"
        const taken = new Set([PANEL_FEATURE, OTHER_FEATURE, ...features.map(({ id }) => id)])
        let id = base
        for (let index = 2; taken.has(id); index++) id = `${base.slice(0, MAX_FEATURE_ID - `-${index}`.length)}-${index}`
        features.push({ id, label })
        return id
    }
    for (let index = 0; index < features.length; index++) features[index] = { ...features[index] }
    const operations = [
        ...doc.operations.filter(({ operation }) => !replaced.has(operation.slice(0, operation.indexOf(".")))),
        ...entries.flatMap(({ group, names }) => names.map(({ value, label, feature }) => ({ operation: `${group}.${value}`, feature: featureId(feature), label }))),
    ]
    const inUse = new Set([OTHER_FEATURE, ...operations.map(({ feature }) => feature)])
    return { operations, features: features.filter(({ id }) => inUse.has(id)) }
}

async function resolveWebsite(websiteId: string | null, current: IObservabilityProject["website"]): Promise<IObservabilityProject["website"]> {
    if (!websiteId) return null
    if (websiteId === current?.id) return current
    try {
        const website = (await listWebsites()).find(({ id }) => id === websiteId)
        if (!website) throw invalid([{ path: ["websiteId"], message: "Este site não existe no Umami" }])
        return website
    } catch (error) {
        if (!(error instanceof TelemetrySourceError)) throw error
        throw unavailable("Não dá para conferir o site agora", error)
    }
}

async function requireEnvironment(environmentId: string | null): Promise<void> {
    if (environmentId && !(await Environment.exists({ _id: environmentId }))) throw invalid([{ path: ["environmentId"], message: "Este ambiente não existe mais no Opex" }])
}

function requireNoCatalogNames(project: string, names: readonly unknown[] | undefined) {
    if (project === OPEX_PROJECT && names?.length) throw invalid([{ path: ["sdkNames"], message: "As operações do SDK no Opex já têm o nome no catálogo do código" }])
}

const auditOf = ({ name, website, environmentId, repository, operations, features, archivedAt, version, mappings }: IObservabilityProject): Record<string, unknown> => ({
    name,
    website: website && { id: website.id, domain: website.domain },
    environmentId,
    repository,
    groups: mappingAt(mappings, Date.now())?.groups ?? [],
    operations,
    features,
    archivedAt,
    version,
})

/** Só o que mudou. */
function difference(before: Record<string, unknown>, after: Record<string, unknown>) {
    const keys = Object.keys(after).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    return { antes: Object.fromEntries(keys.map((key) => [key, before[key]])), depois: Object.fromEntries(keys.map((key) => [key, after[key]])) }
}

async function finish(before: IObservabilityProject | null, after: IObservabilityProject, actor: ProjectActor): Promise<ObservabilityProjectDetailDto> {
    const { antes, depois } = before ? difference(auditOf(before), auditOf(after)) : { antes: undefined, depois: auditOf(after) }
    await recordAudit({ userId: actor.id, entidade: "ObservabilityProject", entidadeId: after._id, acao: before ? "ATUALIZAR" : "CRIAR", antes, depois: { ...depois, origem: actor.via, autor: actor.name } })
    await publishAppEvent(OBSERVABILITY_UPDATED_EVENT, { project: after._id, part: "project" })
    return detailOf(new ObservedProject(after))
}

/** Já há horas gravadas. O estado cobre os projetos consolidados antes de a marca existir. */
const consolidatedOf = async ({ _id, historyAt }: IObservabilityProject) => Boolean(historyAt ?? (await ObservabilityState.findById(stateId(_id)).select({ consolidatedUntil: 1 }).lean<{ consolidatedUntil?: Date | null } | null>())?.consolidatedUntil)

/** Grava sobre a versão lida; nulo quando o cadastro já não é o que foi lido. */
const saveOver = ({ id }: ObservedProject, filter: { version: number; historyAt?: null }, change: Partial<IObservabilityProject>, actor: ProjectActor, now: Date) =>
    ObservabilityProject.findOneAndUpdate(
        { _id: id, ...filter },
        { $set: { ...change, updatedAt: now, updatedBy: { id: actor.id, name: actor.name, via: actor.via } }, $inc: { version: 1 } },
        { returnDocument: "after", runValidators: true },
    ).lean<IObservabilityProject | null>()

/** Quem chegou depois de outra edição recebe 409 e nada muda. */
async function save(observed: ObservedProject, version: number, change: Partial<IObservabilityProject>, actor: ProjectActor, now: Date, groups: MetricGroup[] | null = null): Promise<IObservabilityProject> {
    const { doc } = observed
    const consolidated = groups !== null && (await consolidatedOf(doc))
    const changeWith = (started: boolean) => (groups ? { ...change, mappings: withMapping(doc.mappings, groups, { now: now.getTime(), by: actor.name, consolidated: started }) } : change)
    // Sem histórico, a mudança vale desde o início dos dados. Se a rotina o começar neste meio-tempo, vale da hora corrente em diante.
    const saved = groups && !consolidated ? ((await saveOver(observed, { version, historyAt: null }, changeWith(false), actor, now)) ?? (await saveOver(observed, { version }, changeWith(true), actor, now))) : await saveOver(observed, { version }, changeWith(true), actor, now)
    if (!saved) throw conflict()
    return saved
}

async function create(input: CreateObservabilityProjectValues, actor: ProjectActor, now: Date): Promise<ObservabilityProjectDetailDto> {
    if (await ObservabilityProject.exists({ _id: input.project })) throw new DomainError(409, "Este projeto já está cadastrado", "ALREADY_REGISTERED")
    const targets = await listTargets()
    if (!targets.items.some(({ project }) => project === input.project)) throw invalid([{ path: ["project"], message: "O Prometheus ainda não coleta este projeto. Adicione o alvo antes de cadastrar" }])
    requireNoCatalogNames(input.project, input.sdkNames)
    const [website, { groups, ids }] = await Promise.all([resolveWebsite(input.websiteId, null), resolveMapping(input.project, input.groups, null), requireEnvironment(input.environmentId)])
    const doc: IObservabilityProject = {
        _id: input.project,
        name: input.name,
        website,
        websiteHint: null,
        environmentId: input.environmentId,
        environmentSince: null,
        repository: input.repository?.toLowerCase() ?? null,
        mappings: groups.length > 0 ? withMapping([], groups, { now: now.getTime(), by: actor.name, consolidated: false }) : [],
        ...applyNames({ operations: [], features: [{ id: OTHER_FEATURE, label: "Outros" }] }, [...input.groups.map(({ names }, index) => ({ group: ids[index], names })), { group: SDK_GROUP, names: input.sdkNames }]),
        sdk: null,
        pastRepositories: [],
        historyAt: null,
        pauses: [],
        archivedAt: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
        updatedBy: { id: actor.id, name: actor.name, via: actor.via },
    }
    try {
        await ObservabilityProject.create(doc)
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error
        throw new DomainError(409, "Este projeto já está cadastrado", "ALREADY_REGISTERED")
    }
    await ObservabilityState.updateOne({ _id: stateId(doc._id) }, { $set: { project: doc._id, environment: "production", mapped: true, umami: websiteSignal(website, now) } }, { upsert: true })
    return finish(null, doc, actor)
}

async function update(id: string, input: UpdateObservabilityProjectValues, actor: ProjectActor, now: Date): Promise<ObservabilityProjectDetailDto> {
    const observed = await requireObservedProject(id)
    const { doc } = observed
    if (doc.version !== input.version) throw conflict()
    requireNoCatalogNames(id, input.sdkNames)
    const change: Partial<IObservabilityProject> = {}
    if (input.name !== undefined && input.name !== doc.name) change.name = input.name
    if (input.websiteId !== undefined && input.websiteId !== (doc.website?.id ?? null)) {
        change.website = await resolveWebsite(input.websiteId, doc.website)
        change.websiteHint = null
    }
    if (input.environmentId !== undefined && input.environmentId !== doc.environmentId) {
        await requireEnvironment(input.environmentId)
        change.environmentId = input.environmentId
        // Sem nenhuma versão registrada, não há nada a preservar: entram todos os deploys guardados.
        change.environmentSince = (await ObservabilityRelease.exists({ project: id })) ? now : null
    }
    const repository = input.repository === undefined ? doc.repository : (input.repository?.toLowerCase() ?? null)
    if (repository !== doc.repository) {
        change.repository = repository
        change.pastRepositories = [...new Set([...(doc.pastRepositories ?? []), ...(doc.repository ? [doc.repository] : [])])].filter((item) => item !== repository)
    }
    const names: { group: string; names: MetricGroupOutput["names"] }[] = []
    let mapping: MetricGroup[] | null = null
    if (input.groups) {
        const { groups, ids } = await resolveMapping(id, input.groups, observed)
        if (!sameGroups(groups, observed.groups)) mapping = groups
        names.push(...input.groups.map((group, index) => ({ group: ids[index], names: group.names })))
    }
    if (input.sdkNames) names.push({ group: SDK_GROUP, names: input.sdkNames })
    if (names.length > 0) {
        const next = applyNames(doc, names)
        const key = ({ operations, features }: typeof next) => JSON.stringify([operations.map(({ operation, feature, label }) => [operation, feature, label]).sort(), features.map(({ id: feature, label }) => [feature, label]).sort()])
        if (key(next) !== key(doc)) Object.assign(change, next)
    }
    if (Object.keys(change).length === 0 && !mapping) return detailOf(observed)
    const saved = await save(observed, input.version, change, actor, now, mapping)
    if ("website" in change) await ObservabilityState.updateOne({ _id: stateId(id) }, { $set: { umami: websiteSignal(saved.website, now) } })
    // As comparações concluídas valem por commit; as que falharam podem dar certo no repositório novo.
    if ("repository" in change) await ObservabilityDiff.deleteMany({ project: id, state: "failed" })
    return finish(doc, saved, actor)
}

async function setArchived(id: string, version: number, archived: boolean, actor: ProjectActor, now: Date): Promise<ObservabilityProjectDetailDto> {
    const observed = await requireObservedProject(id)
    const { doc } = observed
    if (archived && id === OPEX_PROJECT) throw new DomainError(409, "O Opex não pode ser arquivado: a saúde do painel depende dele", "NOT_ARCHIVABLE")
    if (doc.version !== version) throw conflict()
    if (Boolean(doc.archivedAt) === archived) throw new DomainError(409, archived ? "O projeto já está arquivado" : "O projeto não está arquivado", "INVALID_STATE")
    const pauses = archived ? [...doc.pauses, { from: now, to: null }] : doc.pauses.map((pause) => (pause.to ? pause : { from: pause.from, to: now }))
    return finish(doc, await save(observed, version, { archivedAt: archived ? now : null, pauses }, actor, now), actor)
}

const measured = async (run: () => Promise<ObservabilityProjectDetailDto>) => {
    await dbConnect()
    return telemetry.measure("observability.project.save", run)
}

export const createObservabilityProject = (input: CreateObservabilityProjectValues, actor: ProjectActor, now = new Date()) => measured(() => create(input, actor, now))
export const updateObservabilityProject = (id: string, input: UpdateObservabilityProjectValues, actor: ProjectActor, now = new Date()) => measured(() => update(id, input, actor, now))
export const archiveObservabilityProject = (id: string, version: number, actor: ProjectActor, now = new Date()) => measured(() => setArchived(id, version, true, actor, now))
export const restoreObservabilityProject = (id: string, version: number, actor: ProjectActor, now = new Date()) => measured(() => setArchived(id, version, false, actor, now))

async function detailOf(observed: ObservedProject): Promise<ObservabilityProjectDetailDto> {
    const { doc, groups } = observed
    const [environment, consolidated] = await Promise.all([doc.environmentId ? Environment.findById(doc.environmentId).select({ name: 1 }).lean<{ name: string } | null>() : null, consolidatedOf(doc)])
    const namesOf = (group: string) =>
        doc.operations.filter(({ operation }) => operation.startsWith(`${group}.`)).map(({ operation, label, feature }) => ({ value: operation.slice(group.length + 1), label, feature: observed.featureLabel(feature) }))
    const since = observed.mappingAt(Date.now())?.effectiveFrom
    return {
        id: doc._id,
        name: doc.name,
        website: doc.website,
        websiteHint: doc.websiteHint,
        environment: doc.environmentId ? { id: doc.environmentId, name: environment?.name ?? "Ambiente removido" } : null,
        repository: doc.repository,
        groups: groups.map(({ limits: _limits, ...group }) => ({ ...group, names: namesOf(group.id) })),
        sdkNames: namesOf(SDK_GROUP),
        sdk: observed.sdk ? { since: new Date(observed.sdk.since).toISOString(), operations: observed.sdk.operations.map(({ value }) => value) } : null,
        mappingSince: since ? new Date(since).toISOString() : null,
        mappingLocked: isPreviewInstance() ? PREVIEW_LOCK : null,
        consolidated,
        archivable: doc._id !== OPEX_PROJECT,
        archivedAt: doc.archivedAt ? new Date(doc.archivedAt).toISOString() : null,
        version: doc.version,
        updatedAt: new Date(doc.updatedAt).toISOString(),
        updatedBy: { name: doc.updatedBy.name, via: doc.updatedBy.via },
    }
}

export async function getObservabilityProject(id: string): Promise<ObservabilityProjectDetailDto> {
    await dbConnect()
    return detailOf(await requireObservedProject(id))
}
