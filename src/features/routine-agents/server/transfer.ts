import { DomainError } from "@/lib/api/route"
import { RoutineAgent, RoutineAgentSecret } from "@/lib/db/models/RoutineAgent"
import { CLONE_NAME_PENDING_REASON, cloneTriggers, isScheduledTrigger } from "../clone"
import { isInvalidRoutineOpexProvider, withRoutineEngineDefaults, type RoutineAgentInput } from "../schemas"
import { routineNameKey } from "../slug"
import { routineAgentTitle } from "../identity-plan"
import {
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

/** JSON dos agentes escolhidos, na ordem do nome. Agente ainda sem nome (gerando, D8) não pode ser exportado. */
export async function exportRoutineAgents(ids: readonly string[], actorId: string): Promise<RoutineExportDto> {
    await routineDb()
    const docs = await RoutineAgent.find({ _id: { $in: [...new Set(ids)] } })
        .sort({ name: 1 })
        .lean<RoutineAgentDoc[]>()
    if (!docs.length) throw EXPORT_EMPTY()
    if (docs.some((doc) => !doc.name?.trim())) throw new DomainError(409, `${CLONE_NAME_PENDING_REASON} para exportá-lo`, "ROUTINE_AGENT_NAME_PENDING")
    const [secrets, { slugById }] = await Promise.all([secretNamesByAgent(docs.map((doc) => doc._id)), mcpMaps()])
    const agents = docs.map((doc) => toFileAgent(exportSourceOf(doc), secrets.get(String(doc._id)) ?? [], slugById))
    const json = formatRoutineAgentsJson(agents, new Date())
    for (const doc of docs) await auditAgent(actorId, String(doc._id), AcaoAuditoria.EXECUTAR, { depois: { operacao: "exportar", quantidade: docs.length } })
    return { json, count: docs.length }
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
