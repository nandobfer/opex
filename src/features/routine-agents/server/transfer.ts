import { DomainError } from "@/lib/api/route"
import { RoutineAgent, RoutineAgentSecret } from "@/lib/db/models/RoutineAgent"
import { CLONE_NAME_PENDING_REASON, cloneTriggers, expectedSecretsOf, isScheduledTrigger, referencedSecretNames } from "../clone"
import { isInvalidRoutineOpexProvider, withRoutineEngineDefaults, type RoutineAgentInput } from "../schemas"
import { routineNameKey } from "../slug"
import { routineAgentTitle } from "../identity-plan"
import {
    fileAgentIssues,
    fileAgentToInput,
    formatRoutineAgentsJson,
    importChanges,
    planImportNames,
    toFileAgent,
    type RoutineAgentsFile,
    type RoutineExportDto,
    type RoutineExportSource,
    type RoutineFileAgent,
    type RoutineImportBody,
    type RoutineImportItemDto,
    type RoutineImportPreviewDto,
    type RoutineImportResultDto,
} from "../transfer"
import { insertRoutineAgent } from "./service"
import { AcaoAuditoria, auditAgent, routineDb, routineLog, type RoutineAgentDoc } from "./shared"

/**
 * Exportar e importar agentes rotineiros em JSON (OPE-257). O Exportar lê os agentes escolhidos e os NOMES dos segredos
 * (projeção de `name`; o valor nunca é lido) e troca os ids dos MCPs do motor Opex pelo slug. A prévia compara o
 * arquivo com o Opex sem gravar nada. O Importar cria agentes NOVOS pelo mesmo caminho do "Novo" e do Clonar
 * (`insertRoutineAgent`): pausados, com os agendados desligados, e o provisionamento normal em seguida.
 */

const EXPORT_EMPTY = () => new DomainError(409, "Nenhum agente para exportar", "ROUTINE_EXPORT_EMPTY")
const NAMES_CHANGED = () => new DomainError(409, "Os nomes mudaram desde a leitura: leia o arquivo de novo", "ROUTINE_IMPORT_NAMES_CHANGED")

/** Configuração gravada no formato do arquivo (com os padrões dos campos novos e o provedor inválido limpo, D9). */
function exportSourceOf(raw: RoutineAgentDoc): RoutineExportSource {
    const doc = withRoutineEngineDefaults(raw)
    const opex = isInvalidRoutineOpexProvider("opex", doc.opex.provider) ? { ...doc.opex, provider: null, model: "", variant: null } : doc.opex
    return {
        name: doc.name ?? "",
        objective: doc.objective ?? "",
        instructions: doc.instructions ?? "",
        engine: doc.engine,
        opex,
        opencode: doc.opencode,
        confirmIrreversible: doc.confirmIrreversible !== false,
        limits: doc.limits,
        triggers: (doc.triggers ?? []).map((state) => state.trigger),
    }
}

/** Slugs dos MCPs do Agente Opex pelos ids e o inverso (o id muda entre instâncias; o slug é único). */
async function mcpMaps(): Promise<{ slugById: Map<string, string>; idBySlug: Map<string, string> }> {
    const { OpexMcpServer } = await import("@/lib/db/models/Opex")
    const rows = await OpexMcpServer.find({}).select({ slug: 1 }).lean<{ _id: unknown; slug: string }[]>()
    return { slugById: new Map(rows.map((row) => [String(row._id), row.slug])), idBySlug: new Map(rows.map((row) => [row.slug, String(row._id)])) }
}

/** Nomes dos segredos por agente, numa consulta (projeção de `name`: o valor cifrado nunca é lido). */
async function secretNamesByAgent(ids: readonly RoutineAgentDoc["_id"][]): Promise<Map<string, string[]>> {
    const rows = await RoutineAgentSecret.find({ agentId: { $in: ids } })
        .select({ agentId: 1, name: 1 })
        .sort({ name: 1 })
        .lean<{ agentId: unknown; name: string }[]>()
    const result = new Map<string, string[]>()
    for (const row of rows) result.set(String(row.agentId), [...(result.get(String(row.agentId)) ?? []), row.name])
    for (const names of result.values()) names.sort()
    return result
}

/**
 * JSON dos agentes escolhidos, na ordem do nome. Agente ainda sem nome (gerando, D8) não pode ser exportado. Os nomes
 * dos segredos são os cadastrados mais os ainda pendentes do clone/importação (reexportar não perde o aviso). Cada
 * agente é conferido com as regras do Importar: o que não passaria (ex.: provedor inválido de antes da D9) fica fora,
 * com o motivo em `skipped`, para o arquivo nunca ser recusado inteiro no destino.
 */
export async function exportRoutineAgents(ids: readonly string[], actorId: string): Promise<RoutineExportDto> {
    await routineDb()
    const docs = await RoutineAgent.find({ _id: { $in: [...new Set(ids)] } })
        .sort({ name: 1 })
        .lean<RoutineAgentDoc[]>()
    if (!docs.length) throw EXPORT_EMPTY()
    if (docs.some((doc) => !doc.name?.trim())) throw new DomainError(409, `${CLONE_NAME_PENDING_REASON} para exportá-lo`, "ROUTINE_AGENT_NAME_PENDING")
    const [secrets, { slugById }] = await Promise.all([secretNamesByAgent(docs.map((doc) => doc._id)), mcpMaps()])
    const exported: { doc: RoutineAgentDoc; agent: RoutineFileAgent }[] = []
    const skipped: RoutineExportDto["skipped"] = []
    for (const doc of docs) {
        const secretNames = referencedSecretNames(secrets.get(String(doc._id)) ?? [], expectedSecretsOf(doc))
        const agent = toFileAgent(exportSourceOf(doc), secretNames, slugById)
        const issues = fileAgentIssues(agent)
        if (issues.length) skipped.push({ id: String(doc._id), name: doc.name, reason: issues.map((issue) => issue.message).join("; ") })
        else exported.push({ doc, agent })
    }
    if (!exported.length) {
        throw new DomainError(409, `Nenhum agente escolhido pode ser exportado: ${skipped.map((item) => `${item.name} (${item.reason})`).join(", ")}. Corrija a configuração em Configurar e tente de novo.`, "ROUTINE_EXPORT_INVALID", { skipped })
    }
    const json = formatRoutineAgentsJson(
        exported.map((item) => item.agent),
        new Date(),
    )
    for (const { doc } of exported) await auditAgent(actorId, String(doc._id), AcaoAuditoria.EXECUTAR, { depois: { operacao: "exportar", quantidade: exported.length } })
    return { json, count: exported.length, skipped }
}

/** Provedores configurados (para avisar o motor Opex sem chave). Falha na leitura = sem aviso. */
async function configuredProviders(): Promise<Map<string, { name: string; configured: boolean }> | null> {
    try {
        const { getAiProviderStatuses } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/catalog")
        return new Map((await getAiProviderStatuses()).map((status) => [String(status.id), { name: status.name, configured: status.configured }]))
    } catch (error) {
        routineLog.warn({ err: error instanceof Error ? error.message : String(error) }, "[routine-agents] situação dos provedores indisponível na prévia da importação")
        return null
    }
}

/** Prazo de cada consulta ao catálogo na prévia: um provedor lento não segura a revisão do lote inteiro. */
export const PREVIEW_CATALOG_TIMEOUT_MS = 8_000

/** O catálogo de um provedor com prazo: aborta a consulta (o sinal chega ao HTTP) e rejeita ao expirar. */
async function catalogWithDeadline<T>(load: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            controller.abort()
            reject(new Error(`catálogo sem resposta em ${PREVIEW_CATALOG_TIMEOUT_MS / 1000} s`))
        }, PREVIEW_CATALOG_TIMEOUT_MS)
    })
    try {
        return await Promise.race([load(controller.signal), deadline])
    } finally {
        clearTimeout(timer)
    }
}

/**
 * Modelos disponíveis de cada provedor Opex do arquivo (uma consulta ao catálogo por provedor configurado, em paralelo e
 * com prazo). `null` = catálogo não consultado (falha ou prazo esgotado): o card diz que o modelo não foi conferido.
 */
async function opexModelCatalogs(providerIds: readonly string[], providers: ReadonlyMap<string, { configured: boolean }> | null): Promise<Map<string, Set<string> | null>> {
    const result = new Map<string, Set<string> | null>()
    const wanted = providerIds.filter((id) => providers?.get(id)?.configured)
    if (!wanted.length) return result
    const { listAiModels } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/catalog")
    await Promise.all(
        wanted.map(async (id) => {
            try {
                const models = await catalogWithDeadline((signal) => listAiModels(id as Parameters<typeof listAiModels>[0], { signal }))
                result.set(id, new Set(models.map((model) => model.id)))
            } catch (error) {
                routineLog.warn({ provider: id, err: error instanceof Error ? error.message : String(error) }, "[routine-agents] catálogo de modelos indisponível na prévia da importação")
                result.set(id, null)
            }
        }),
    )
    return result
}

async function existingOpexSkills(names: readonly string[]): Promise<Set<string>> {
    if (!names.length) return new Set()
    const { existingSkillNames } = await import("@/features/opex-agent/server/skills/service")
    return existingSkillNames(names)
}

/** MCPs do arquivo (slugs) trocados pelos ids locais; os que não existem aqui saem e viram aviso. */
function resolveMcps(input: RoutineAgentInput, idBySlug: ReadonlyMap<string, string>): { input: RoutineAgentInput; missing: string[] } {
    const missing = input.opex.enabledMcpServers.filter((slug) => !idBySlug.has(slug))
    const ids = input.opex.enabledMcpServers.flatMap((slug) => idBySlug.get(slug) ?? [])
    return { input: { ...input, opex: { ...input.opex, enabledMcpServers: [...new Set(ids)] } }, missing }
}

const modelLabel = (input: RoutineAgentInput) => (input.engine === "opex" ? [input.opex.provider, input.opex.model].filter(Boolean).join("/") : input.opencode.model)

/** Prévia do Importar: situação, nome final, diferenças e avisos de cada agente do arquivo. Nada é gravado. */
export async function previewRoutineImport(file: RoutineAgentsFile): Promise<RoutineImportPreviewDto> {
    await routineDb()
    const existingDocs = await RoutineAgent.find({}).lean<RoutineAgentDoc[]>()
    const byKey = new Map(existingDocs.map((doc) => [doc.nameKey, doc]))
    const plan = planImportNames(
        file.agents.map((agent) => agent.name),
        existingDocs.map((doc) => doc.nameKey),
    )
    const skillNames = [...new Set(file.agents.flatMap((agent) => agent.opex?.enabledSkills ?? []))]
    const [{ idBySlug }, skills, providers] = await Promise.all([mcpMaps(), existingOpexSkills(skillNames), configuredProviders()])
    const opexProviders = [...new Set(file.agents.flatMap((agent) => (fileAgentToInput(agent).engine === "opex" && agent.opex?.provider ? [agent.opex.provider] : [])))]
    const catalogs = await opexModelCatalogs(opexProviders, providers)

    const items = file.agents.map((agent, key): RoutineImportItemDto => {
        const { input, missing } = resolveMcps(fileAgentToInput(agent), idBySlug)
        const { status, finalName } = plan[key]!
        // O repetido no arquivo cujo nome também existe no Opex também mostra o agente de mesmo nome e as diferenças.
        const existingDoc = byKey.get(routineNameKey(agent.name))
        const warnings: string[] = missing.map((slug) => `MCP "${slug}" não existe neste Opex: sai da lista`)
        if (input.engine === "opex") {
            for (const skill of input.opex.enabledSkills) if (!skills.has(skill)) warnings.push(`Skill do Agente Opex "${skill}" não existe neste Opex: instale em Integrações › Agentes › Agente Opex › Skills`)
            const provider = input.opex.provider ? providers?.get(input.opex.provider) : undefined
            if (input.opex.provider && providers && !provider?.configured) warnings.push(`Provedor "${provider?.name ?? input.opex.provider}" não está configurado neste Opex`)
            else if (input.opex.provider && catalogs.has(input.opex.provider)) {
                const catalog = catalogs.get(input.opex.provider)
                const providerName = provider?.name ?? input.opex.provider
                if (catalog === null) warnings.push(`Não foi possível consultar os modelos de ${providerName}: o modelo "${input.opex.model}" não foi conferido`)
                else if (catalog && !catalog.has(input.opex.model)) warnings.push(`Modelo "${input.opex.model}" não está disponível em ${providerName} neste Opex: escolha outro em Configurar antes de retomar`)
            } else if (input.opex.provider && !providers) warnings.push(`Não foi possível consultar os provedores deste Opex: o modelo "${input.opex.model}" não foi conferido`)
        } else {
            warnings.push("O modelo do OpenCode no host não é conferido na importação")
        }
        return {
            key,
            name: agent.name,
            finalName,
            status,
            existing: existingDoc ? { id: String(existingDoc._id), title: routineAgentTitle(existingDoc.name), archived: existingDoc.status === "archived" } : null,
            engine: input.engine,
            model: modelLabel(input),
            scheduledDisabled: input.triggers.filter((trigger) => isScheduledTrigger(trigger) && trigger.enabled).length,
            webhook: input.triggers.some((trigger) => trigger.kind === "webhook"),
            secretNames: agent.secretNames ?? [],
            changes: existingDoc ? importChanges(exportSourceOf(existingDoc), input) : [],
            warnings,
        }
    })
    return { items }
}

/**
 * Importar: cria os agentes marcados, na ordem do arquivo, com o nome final da revisão. Antes de gravar, confere que os
 * nomes continuam livres e únicos entre si (senão 409 `ROUTINE_IMPORT_NAMES_CHANGED`, sem criar nada). Uma falha no meio
 * (corrida) responde 409 `ROUTINE_IMPORT_PARTIAL` com os criados e as falhas.
 */
export async function importRoutineAgents(body: RoutineImportBody, actorId: string): Promise<RoutineImportResultDto> {
    await routineDb()
    const items = [...body.items].sort((a, b) => a.key - b.key)
    const keys = items.map((item) => routineNameKey(item.name))
    if (new Set(keys).size !== keys.length) throw NAMES_CHANGED()
    if (await RoutineAgent.findOne({ nameKey: { $in: keys } }).select({ _id: 1 }).lean()) throw NAMES_CHANGED()

    const { idBySlug } = await mcpMaps()
    const exportedAt = body.exportedAt ? new Date(body.exportedAt) : null
    const result: RoutineImportResultDto = { created: [], failed: [] }
    for (const item of items) {
        const agent: RoutineFileAgent = item.agent
        const resolved = resolveMcps(fileAgentToInput(agent), idBySlug).input
        const input: RoutineAgentInput = { ...resolved, name: item.name, triggers: cloneTriggers(resolved.triggers, { disableScheduled: true }) }
        const secretNames = [...new Set(agent.secretNames ?? [])]
        try {
            const doc = await insertRoutineAgent(input, actorId, {
                status: "paused",
                importedFrom: { name: agent.name, secretNames, exportedAt, at: new Date(), manualWhilePaused: true },
                audit: { evento: "importar", origem: { arquivo: { quantidade: body.total, exportedAt: body.exportedAt ?? null }, item: item.key, nomeNoArquivo: agent.name }, segredosPendentes: secretNames },
            })
            result.created.push({ id: String(doc._id), name: doc.name })
        } catch (error) {
            const message = error instanceof DomainError ? error.message : "Não foi possível criar o agente"
            routineLog.warn({ key: item.key, err: error instanceof Error ? error.message : String(error) }, "[routine-agents] agente do arquivo não importado")
            result.failed.push({ key: item.key, name: item.name, message })
        }
    }
    if (result.failed.length) {
        const message = `${result.created.length} de ${items.length} agentes importados; ${result.failed.length === 1 ? "1 falhou" : `${result.failed.length} falharam`}: ${result.failed[0]!.message}`
        throw new DomainError(409, message, "ROUTINE_IMPORT_PARTIAL", result)
    }
    return result
}
