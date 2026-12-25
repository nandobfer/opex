import { z } from "zod"
import { githubGetWithPublicFallback } from "@/features/github/client"
import { observabilityReadSchema, type ObservabilityReadInput } from "@/features/observability/schemas"
import { runObservabilityRead } from "@/features/observability/server/contract"
import { READ_TOOL_DESCRIPTION, READ_TOOL_NAME } from "@/features/observability/tool"
import type { CompareDto, EvidenceDto, ObservabilityEnvelope, OperationsDto, OverviewDto } from "@/features/observability/types"
import { DomainError } from "@/lib/api/route"
import { DevTask } from "@/lib/db/models/DevTask"
import { TaskDelivery } from "@/lib/db/models/Epic"
import { loggerFor } from "@/lib/logger"
import { MAX_CODE_LINES, MAX_CODE_READS, MAX_FACTS_PER_READ, MAX_READS, MAX_TOOL_RESULT_CHARS, READ_CODE_TOOL, READ_DELIVERY_TOOL } from "../constants"
import { factLine, factsFromCompare, factsFromEvidence, factsFromOperations, factsFromOverview, type FactContext } from "../logic/facts"
import { isReadablePath } from "../logic/code-paths"
import { dataBlock } from "../prompt"
import { readCodeSchema, readDeliverySchema } from "../schemas"
import type { DeliveryScopeDto, EvidenceCheckDto, FactDraft } from "../types"
import type { GrantScope } from "./collect"
import { addFacts } from "./fact-store"
import { errorForLog } from "./log"

/**
 * Leituras oferecidas ao agente, iguais nos dois motores: no Opex entram como ferramentas do turno e no host chegam pelo MCP da
 * análise. Nenhuma grava nada além dos fatos lidos.
 */

const log = loggerFor({ feature: "prognostic-agent" })

export interface ToolContext {
    runId: string
    epicId: string
    scope: GrantScope
    deliveries: readonly DeliveryScopeDto[]
    /** Operações confirmadas só para cada entrega: a coleta já decidiu quem é dono do quê. */
    checks: readonly EvidenceCheckDto[]
    readCode: boolean
    signal?: AbortSignal
    onStep: (label: string, kind: "read" | "warning") => Promise<void>
    /** Conta a leitura e devolve quantas já foram feitas, incluindo esta. Vale entre requisições. */
    countRead: (kind: "read" | "code") => Promise<number>
}

export interface ToolResult {
    text: string
    isError: boolean
}

const schemas = { [READ_TOOL_NAME]: observabilityReadSchema, [READ_DELIVERY_TOOL]: readDeliverySchema, [READ_CODE_TOOL]: readCodeSchema } as const
type ToolName = keyof typeof schemas

export const toolNames = (readCode: boolean): string[] => [READ_TOOL_NAME, READ_DELIVERY_TOOL, ...(readCode ? [READ_CODE_TOOL] : [])]

export interface ToolDefinition {
    name: string
    title: string
    description: string
    schema: z.ZodType
}

export function toolDefinitions({ readCode, scope }: Pick<ToolContext, "readCode" | "scope">): ToolDefinition[] {
    const range = `Este acesso cobre: projetos ${scope.projects.join(", ")}; ambiente ${scope.environments.join(", ")}; de ${new Date(scope.from).toISOString()} a ${new Date(scope.to).toISOString()}.`
    const all: Record<ToolName, Omit<ToolDefinition, "name" | "schema">> = {
        [READ_TOOL_NAME]: { title: "Ler as medições", description: `${READ_TOOL_DESCRIPTION} ${range} As medições voltam como fatos numerados (F1, F2): cite esses ids no relatório. Para medir uma entrega, filtre com o id dela em \`tasks\`: só assim a leitura fica nas versões em que ela esteve no ar e os fatos são atribuídos a ela.` },
        [READ_DELIVERY_TOOL]: { title: "Ler uma entrega", description: "Devolve a descrição, a especificação e os Pull Requests de uma entrega desta análise." },
        [READ_CODE_TOOL]: { title: "Ler código publicado", description: `Devolve até ${MAX_CODE_LINES} linhas de um arquivo alterado por um Pull Request da entrega, no commit publicado.` },
    }
    return toolNames(readCode).map((name) => ({ name, ...all[name as ToolName], schema: schemas[name as ToolName] }))
}

const refused = (message: string) => new DomainError(403, message, "OUT_OF_SCOPE")
const clip = (text: string, limit = MAX_TOOL_RESULT_CHARS) => (text.length > limit ? `${text.slice(0, limit)}\n(resposta cortada)` : text)

function deliveryOf({ deliveries }: ToolContext, code: string): DeliveryScopeDto {
    const found = deliveries.find((delivery) => delivery.code.toLowerCase() === code.toLowerCase())
    if (!found) throw refused(`A entrega ${code} não faz parte desta análise`)
    return found
}

/**
 * Entrega dona da operação, só quando a leitura usou o recorte de exposição da E05: o filtro pela tarefa ou, entre versões, uma
 * versão que contém a entrega. Sem isso, a medição pode vir de quando ela não estava no ar e fica no épico.
 */
export function ownerLookup({ checks, deliveries }: Pick<ToolContext, "checks" | "deliveries">, project: string | null, { query, tasks, compareBy, b }: Pick<ObservabilityReadInput, "query" | "tasks" | "compareBy" | "b">): FactContext["ownerOf"] {
    const owners = new Map<string, string>()
    for (const { taskId, operations } of checks) {
        const delivery = taskId ? deliveries.find((item) => item.taskId === taskId) : null
        if (!delivery?.publishedAt || delivery.project?.id !== project) continue
        const exposed = query === "compare" && compareBy === "release" ? delivery.releases.some(({ id }) => id === b) : tasks?.includes(delivery.taskId)
        if (!exposed) continue
        for (const { operation } of operations) owners.set(operation, delivery.taskId)
    }
    return (operation) => owners.get(operation) ?? null
}

function filterKey(input: ObservabilityReadInput): string {
    const { query: _query, project: _project, environment: _environment, period: _period, from: _from, to: _to, page: _page, resolution: _resolution, ...filters } = input
    const used = Object.entries(filters).filter(([, value]) => value !== undefined && (!Array.isArray(value) || value.length > 0))
    return used.length > 0 ? JSON.stringify(Object.fromEntries(used.sort(([a], [b]) => (a < b ? -1 : 1)))) : ""
}

function draftsOf(input: ObservabilityReadInput, envelope: ObservabilityEnvelope<unknown>, context: ToolContext): FactDraft[] | null {
    const filter = filterKey(input)
    const facts: FactContext = { filter, ownerOf: ownerLookup(context, envelope.project, input), input }
    switch (input.query) {
        case "compare":
            return factsFromCompare(envelope as ObservabilityEnvelope<CompareDto>, facts)
        case "operations":
            return factsFromOperations(envelope as ObservabilityEnvelope<OperationsDto>, facts)
        case "overview":
            return factsFromOverview(envelope as ObservabilityEnvelope<OverviewDto>, facts)
        case "evidence": {
            const operation = input.operations?.length === 1 ? input.operations[0] : null
            return factsFromEvidence(envelope as ObservabilityEnvelope<EvidenceDto>, facts, { operation, label: operation ?? "recorte pedido", kind: input.kind ?? null })
        }
        default:
            return null
    }
}

async function readObservability(input: ObservabilityReadInput, context: ToolContext): Promise<string> {
    const tasks = new Set(context.deliveries.map(({ taskId }) => taskId))
    if (input.tasks?.some((id) => !tasks.has(id))) throw refused("O filtro pede uma tarefa que não faz parte desta análise")
    if (input.epics?.some((id) => id !== context.epicId)) throw refused("O filtro pede um épico que não faz parte desta análise")
    const envelope = (await runObservabilityRead(input, context.scope)) as ObservabilityEnvelope<unknown>
    const drafts = draftsOf(input, envelope, context)
    const limits = envelope.gaps.map(({ message }) => message)
    await context.onStep(`Leitura das medições: ${input.query}${input.project ? ` de ${input.project}` : ""}`, "read")
    // Consultas sem fatos ajudam a entender o recorte, mas não sustentam número no relatório.
    if (!drafts) return [dataBlock("observabilidade", clip(JSON.stringify(envelope.data))), `Esta consulta não gera fatos: use compare, operations, overview ou evidence para citar números.${limits.length ? ` Limites: ${limits.join(" ")}` : ""}`].join("\n")
    const { facts, omitted } = await addFacts(context.runId, drafts.slice(0, MAX_FACTS_PER_READ))
    const codes = new Map(context.deliveries.map(({ taskId, code }) => [taskId, code]))
    const left = Math.max(0, drafts.length - MAX_FACTS_PER_READ) + omitted
    const lines = facts.map((fact) => factLine(fact, (taskId) => codes.get(taskId) ?? null))
    const occurrences = input.query === "evidence" ? (envelope as ObservabilityEnvelope<EvidenceDto>).data.items.slice(0, 30).map(({ at, operation, kind, errorType, status, durationMs, releaseLabel }) => [at, operation, kind, errorType, status, `${durationMs} ms`, releaseLabel].filter((item) => item !== null).join(" | ")) : []
    return [
        dataBlock("fatos", clip(lines.join("\n") || "Nenhuma medição neste recorte.")),
        ...(occurrences.length ? [dataBlock("ocorrências", clip(occurrences.join("\n"), 8_000))] : []),
        ...(left > 0 ? [`${left} medições ficaram de fora: filtre por operação para vê-las.`] : []),
        ...(limits.length ? [`Limites: ${limits.join(" ")}`] : []),
    ].join("\n")
}

const pullsOf = async (taskId: string) => (await TaskDelivery.findOne({ key: `task:${taskId}` }).lean())?.prs.filter(({ state }) => state === "merged") ?? []

interface PullFile {
    filename: string
    status: string
    additions: number
    deletions: number
}

const pullFiles = (repo: string, number: number, signal?: AbortSignal) => githubGetWithPublicFallback<PullFile[]>(`/repos/${repo}/pulls/${number}/files?per_page=100`, { signal })

async function readDelivery(code: string, context: ToolContext): Promise<string> {
    const delivery = deliveryOf(context, code)
    const [task, pulls] = await Promise.all([DevTask.findById(delivery.taskId).select({ title: 1, description: 1, technicalSpec: 1 }).lean(), pullsOf(delivery.taskId)])
    const lines = [`Título: ${task?.title ?? delivery.title}`, `Descrição:\n${(task?.description ?? "Sem descrição").slice(0, 8_000)}`]
    if (task?.technicalSpec) lines.push(`Especificação:\n${task.technicalSpec.slice(0, 6_000)}`)
    for (const pull of pulls) {
        lines.push(`PR ${pull.repo}#${pull.number}: ${pull.title}`)
        if (!context.readCode) continue
        const files = await pullFiles(pull.repo, pull.number, context.signal).catch(() => null)
        lines.push(files ? files.filter(({ filename }) => isReadablePath(filename)).map(({ filename, additions, deletions }) => `  ${filename} (+${additions} -${deletions})`).join("\n") : "  (arquivos indisponíveis agora)")
    }
    await context.onStep(`Leitura da entrega ${delivery.code}`, "read")
    return dataBlock(`entrega ${delivery.code}`, clip(lines.join("\n")))
}

async function readCode({ code, path, startLine = 1 }: z.output<typeof readCodeSchema>, context: ToolContext): Promise<string> {
    const delivery = deliveryOf(context, code)
    if (!isReadablePath(path)) throw refused("Este arquivo não pode ser lido na análise")
    for (const { repo, number, mergeSha } of await pullsOf(delivery.taskId)) {
        if (!mergeSha) continue
        const files = await pullFiles(repo, number, context.signal)
        if (!files.some(({ filename, status }) => filename === path && status !== "removed")) continue
        const file = await githubGetWithPublicFallback<{ type?: string; encoding?: string; content?: string }>(`/repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${mergeSha}`, { signal: context.signal })
        if (file.type !== "file" || file.encoding !== "base64" || !file.content) throw new DomainError(422, "O arquivo é grande demais ou não é de texto", "UNREADABLE_FILE")
        const lines = Buffer.from(file.content, "base64").toString("utf8").split("\n")
        const part = lines.slice(startLine - 1, startLine - 1 + MAX_CODE_LINES)
        await context.onStep(`Leitura de código: ${path}`, "read")
        return dataBlock(`${repo}@${mergeSha.slice(0, 7)} ${path}`, clip([`Linhas ${startLine} a ${startLine + part.length - 1} de ${lines.length}`, ...part].join("\n")))
    }
    throw refused("O arquivo não foi alterado por um Pull Request desta entrega")
}

export async function runPrognosticTool(name: string, args: unknown, context: ToolContext): Promise<ToolResult> {
    if (!toolNames(context.readCode).includes(name)) return { text: `Ferramenta desconhecida: ${name}`, isError: true }
    const parsed = schemas[name as ToolName].safeParse(args ?? {})
    if (!parsed.success) return { text: `Entrada inválida: ${parsed.error.issues.map(({ path, message }) => `${path.join(".") || "entrada"}: ${message}`).join("; ")}`, isError: true }
    try {
        if ((await context.countRead("read")) > MAX_READS) throw new DomainError(429, "O limite de leituras da análise acabou. Entregue o relatório com o que já tem", "READ_LIMIT")
        if (name === READ_CODE_TOOL && (await context.countRead("code")) > MAX_CODE_READS) throw new DomainError(429, "O limite de leituras de código acabou", "READ_LIMIT")
        const text = name === READ_TOOL_NAME ? await readObservability(parsed.data as ObservabilityReadInput, context) : name === READ_DELIVERY_TOOL ? await readDelivery((parsed.data as z.output<typeof readDeliverySchema>).code, context) : await readCode(parsed.data as z.output<typeof readCodeSchema>, context)
        return { text, isError: false }
    } catch (error) {
        context.signal?.throwIfAborted()
        if (error instanceof DomainError) {
            await context.onStep(`Leitura recusada: ${error.message}`, "warning")
            return { text: `${error.code}: ${error.message}.`, isError: true }
        }
        log.warn({ ...errorForLog(error), runId: context.runId, tool: name }, "[prognostic] falha numa leitura do agente")
        return { text: "Não foi possível fazer esta leitura agora.", isError: true }
    }
}
