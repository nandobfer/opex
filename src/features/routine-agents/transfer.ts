import { z } from "zod"
import { formatIssuePath, parseJsonText, type ImportParseIssue } from "@/lib/json-import"
import { nextCloneName, MAX_ROUTINE_NAME_LENGTH } from "./clone"
import {
    DEFAULT_ROUTINE_AGENT_INPUT,
    MAX_ROUTINE_SECRETS,
    ROUTINE_ENGINES,
    ROUTINE_SECRET_NAME,
    routineAgentInputSchema,
    routineLimitsSchema,
    routineOpencodeEngineSchema,
    routineOpexEngineSchema,
    routineTriggerSchema,
    type RoutineAgentInput,
    type RoutineEngine,
    type RoutineTrigger,
} from "./schemas"
import { routineNameKey } from "./slug"

/**
 * Exportar e importar agentes rotineiros em JSON (OPE-257, módulo PURO): o formato do arquivo (`opex-routine-agents`,
 * versão 1), a leitura com os erros por campo (o MESMO schema na tela e na API), a conversão de/para a configuração do
 * agente, os nomes finais da importação e o resumo da revisão.
 *
 * O arquivo leva o que o Clonar copia (OPE-252): nome, objetivo, instruções, motor (blocos `opex` e `opencode`),
 * confirmação, limites, gatilhos e os NOMES dos segredos. Os MCPs do motor Opex vão pelo **slug** (o id do banco muda
 * entre instâncias, D3). Execuções, memórias, murais, token, pasta, provisionamento, status, ids e valores de segredo
 * nunca entram.
 */

export const ROUTINE_AGENTS_FILE_SCHEMA = "opex-routine-agents"
export const ROUTINE_AGENTS_FILE_VERSION = 1
export const ROUTINE_AGENTS_FILE_MAX = 200

export const ROUTINE_FILE_SCHEMA_MESSAGE = `Esse JSON não é uma lista de agentes rotineiros ("${ROUTINE_AGENTS_FILE_SCHEMA}")`
export const ROUTINE_FILE_VERSION_MESSAGE = `Versão não suportada: use ${ROUTINE_AGENTS_FILE_VERSION}`
/**
 * Teto dos nomes de segredo por agente no arquivo: os cadastrados (até `MAX_ROUTINE_SECRETS`) mais os pendentes do clone
 * ou da importação (até outros tantos). Cobre os agentes já gravados — inclusive clones de antes da OPE-257, quando só
 * os cadastrados contavam —, então o Exportar nunca omite um agente por causa dos segredos. O cadastro continua
 * limitando novas escritas a `MAX_ROUTINE_SECRETS` nomes referenciados.
 */
export const MAX_ROUTINE_SECRET_REFERENCES = MAX_ROUTINE_SECRETS * 2

export const ROUTINE_FILE_MAX_MESSAGE = `No máximo ${ROUTINE_AGENTS_FILE_MAX} agentes por arquivo`

/**
 * O menor documento válido (exemplo do campo "Colar texto"): nome, objetivo e o modelo do motor. Os demais campos
 * assumem o padrão do "Novo agente"; o motor padrão é o Opex, que exige provedor e modelo (regra do editor).
 */
export const ROUTINE_IMPORT_EXAMPLE = '{ "$schema": "opex-routine-agents", "version": 1, "agents": [{ "name": "Garimpeiro", "objective": "Garimpar vagas", "opex": { "provider": "anthropic", "model": "claude-sonnet-4-5" } }] }'

/** Chave desconhecida vira "Campo desconhecido" (no lugar da mensagem em inglês do Zod). */
const strict = { error: (issue: { code?: string; keys?: string[] }) => (issue.code === "unrecognized_keys" ? `Campo desconhecido: ${(issue.keys ?? []).map((key) => `"${key}"`).join(", ")}` : undefined) }

const nameSchema = z
    .string({ error: "Informe o nome do agente" })
    .trim()
    .min(2, "Nome com no mínimo 2 caracteres")
    .max(MAX_ROUTINE_NAME_LENGTH, `Nome com no máximo ${MAX_ROUTINE_NAME_LENGTH} caracteres`)

/**
 * Um agente do arquivo: `name`, objetivo ou instruções e o modelo do motor (provedor e modelo no Opex, o padrão; modelo
 * no OpenCode), conferidos pelas regras do editor; os demais campos assumem o padrão do "Novo agente" (D5). Chave
 * desconhecida é erro.
 */
export const fileAgentSchema = z.strictObject(
    {
        name: nameSchema,
        objective: routineAgentInputSchema.shape.objective.optional(),
        instructions: routineAgentInputSchema.shape.instructions.optional(),
        engine: z.enum(ROUTINE_ENGINES, { error: "Motor inválido: use opex ou opencode" }).optional(),
        opex: z.strictObject(routineOpexEngineSchema.partial().shape, strict).optional(),
        opencode: z.strictObject(routineOpencodeEngineSchema.partial().shape, strict).optional(),
        confirmIrreversible: z.boolean({ error: "Use verdadeiro ou falso" }).optional(),
        limits: z.strictObject(routineLimitsSchema.partial().shape, strict).optional(),
        triggers: z.array(routineTriggerSchema).max(20, "No máximo 20 gatilhos").optional(),
        /** Nomes dos segredos que o agente usa (nunca valores): cadastrados + pendentes, até `MAX_ROUTINE_SECRET_REFERENCES`. */
        secretNames: z
            .array(z.string().trim().regex(ROUTINE_SECRET_NAME, "Nome de segredo inválido (use maiúsculas, números e _)"))
            .max(MAX_ROUTINE_SECRET_REFERENCES, `No máximo ${MAX_ROUTINE_SECRET_REFERENCES} nomes de segredo`)
            .optional(),
    },
    strict,
)
export type RoutineFileAgent = z.infer<typeof fileAgentSchema>

/** Configuração do agente a partir do item do arquivo, com os padrões nos campos ausentes. */
export function fileAgentToInput(agent: RoutineFileAgent): RoutineAgentInput {
    const defaults = DEFAULT_ROUTINE_AGENT_INPUT
    return {
        name: agent.name,
        objective: agent.objective ?? defaults.objective,
        instructions: agent.instructions ?? defaults.instructions,
        engine: agent.engine ?? defaults.engine,
        opex: { ...defaults.opex, ...agent.opex },
        opencode: { ...defaults.opencode, ...agent.opencode },
        confirmIrreversible: agent.confirmIrreversible ?? defaults.confirmIrreversible,
        limits: { ...defaults.limits, ...agent.limits },
        triggers: agent.triggers ?? defaults.triggers,
    }
}

/** Regras do agente (as mesmas do editor) aplicadas ao item, com o caminho dentro do documento. */
function addAgentIssues(ctx: z.RefinementCtx, agent: RoutineFileAgent, path: (string | number)[]): void {
    const checked = routineAgentInputSchema.safeParse(fileAgentToInput(agent))
    if (checked.success) return
    for (const issue of checked.error.issues) ctx.addIssue({ code: "custom", path: [...path, ...issue.path.map((part) => (typeof part === "symbol" ? String(part) : part))], message: issue.message })
}

export const routineAgentsFileSchema = z
    .strictObject(
        {
            $schema: z.literal(ROUTINE_AGENTS_FILE_SCHEMA, { error: ROUTINE_FILE_SCHEMA_MESSAGE }).optional(),
            version: z.literal(ROUTINE_AGENTS_FILE_VERSION, { error: ROUTINE_FILE_VERSION_MESSAGE }).optional(),
            exportedAt: z.iso.datetime({ error: "Data da exportação inválida (ISO 8601)" }).optional(),
            agents: z.array(fileAgentSchema, { error: "Informe a lista de agentes (agents)" }).max(ROUTINE_AGENTS_FILE_MAX, ROUTINE_FILE_MAX_MESSAGE),
        },
        strict,
    )
    .superRefine((value, ctx) => value.agents.forEach((agent, index) => addAgentIssues(ctx, agent, ["agents", index])))
export type RoutineAgentsFile = z.infer<typeof routineAgentsFileSchema>

/**
 * Por que um agente não entra num arquivo importável (o Exportar confere cada agente com as mesmas regras do Importar):
 * vazio = válido. Ex.: agente gravado antes da D9 com o OpenCode como provedor do motor Opex.
 */
export function fileAgentIssues(agent: RoutineFileAgent): ImportParseIssue[] {
    const shape = fileAgentSchema.safeParse(agent)
    if (!shape.success) return routineFileIssues(shape.error)
    const checked = routineAgentInputSchema.safeParse(fileAgentToInput(shape.data))
    return checked.success ? [] : routineFileIssues(checked.error)
}

export type ParseRoutineAgentsResult = { ok: true; file: RoutineAgentsFile } | { ok: false; errors: ImportParseIssue[] }

const MAX_ISSUES = 20

/** Erros do Zod com o caminho `agents[1].triggers[0].to`; chave desconhecida aponta para a própria chave. */
export function routineFileIssues(error: z.ZodError): ImportParseIssue[] {
    const issues: ImportParseIssue[] = []
    for (const issue of error.issues) {
        if (issue.code === "unrecognized_keys") {
            for (const key of issue.keys) issues.push({ path: formatIssuePath([...issue.path, key]), message: `Campo desconhecido: "${key}"` })
            continue
        }
        issues.push({ path: formatIssuePath(issue.path), message: issue.message })
    }
    return issues.slice(0, MAX_ISSUES)
}

const SYNTAX_FALLBACK = "JSON inválido: confira se o texto é o mesmo gerado pelo Exportar dos agentes rotineiros"

/** Lê o texto (arquivo ou colado). Lista vazia é válida (a tela mostra "Nenhum agente no arquivo"). */
export function parseRoutineAgentsJson(text: string): ParseRoutineAgentsResult {
    const read = parseJsonText(text, SYNTAX_FALLBACK)
    if (!read.ok) return read
    if (read.value === null || typeof read.value !== "object" || Array.isArray(read.value)) return { ok: false, errors: [{ path: "", message: `O JSON precisa ser um objeto com a lista "agents", como o gerado pelo Exportar` }] }
    const parsed = routineAgentsFileSchema.safeParse(read.value)
    return parsed.success ? { ok: true, file: parsed.data } : { ok: false, errors: routineFileIssues(parsed.error) }
}

/** Configuração gravada de um agente, como o Exportar a lê (os MCPs do motor Opex ainda por id). */
export interface RoutineExportSource {
    name: string
    objective: string
    instructions: string
    engine: RoutineEngine
    opex: RoutineAgentInput["opex"]
    opencode: RoutineAgentInput["opencode"]
    confirmIrreversible: boolean
    limits: RoutineAgentInput["limits"]
    triggers: RoutineTrigger[]
}

/** Item do arquivo a partir do agente: MCPs do motor Opex trocados pelo slug (os que não existem mais saem). */
export function toFileAgent(agent: RoutineExportSource, secretNames: readonly string[], mcpSlugById: ReadonlyMap<string, string>): RoutineFileAgent {
    return {
        name: agent.name,
        objective: agent.objective,
        instructions: agent.instructions,
        engine: agent.engine,
        opex: { ...agent.opex, enabledMcpServers: agent.opex.enabledMcpServers.flatMap((id) => mcpSlugById.get(id) ?? []) },
        opencode: { ...agent.opencode },
        confirmIrreversible: agent.confirmIrreversible,
        limits: { ...agent.limits },
        triggers: agent.triggers.map((trigger) => ({ ...trigger })),
        secretNames: [...secretNames],
    }
}

/** O JSON do Exportar: `$schema`, `version`, `exportedAt` e os agentes, com recuo de 2 espaços. */
export function formatRoutineAgentsJson(agents: readonly RoutineFileAgent[], exportedAt: Date): string {
    const file: RoutineAgentsFile = { $schema: ROUTINE_AGENTS_FILE_SCHEMA, version: ROUTINE_AGENTS_FILE_VERSION, exportedAt: exportedAt.toISOString(), agents: [...agents] }
    return JSON.stringify(file, null, 2)
}

/** Situação de um agente do arquivo: novo, nome já usado no Opex (inclusive arquivado) ou repetido no arquivo. */
export type RoutineImportStatus = "new" | "exists" | "repeated"

export const ROUTINE_IMPORT_STATUS_LABELS: Record<RoutineImportStatus, string> = { new: "Novo", exists: "Já existe", repeated: "Repetido no arquivo" }

/**
 * Nomes finais da importação (D2): na ordem do arquivo, o nome livre fica; o já usado no Opex ou num item anterior do
 * arquivo ganha o próximo número livre (`nextCloneName`). Não depende da seleção: marcar ou desmarcar não muda nomes.
 * A unicidade não diferencia maiúsculas nem acentos (`routineNameKey`).
 */
export function planImportNames(names: readonly string[], takenNameKeys: Iterable<string>): { status: RoutineImportStatus; finalName: string }[] {
    const inOpex = new Set(takenNameKeys)
    const assigned = new Set(inOpex)
    const inFile = new Set<string>()
    return names.map((raw) => {
        const name = raw.trim().replace(/\s+/g, " ")
        const key = routineNameKey(name)
        const status: RoutineImportStatus = inFile.has(key) ? "repeated" : inOpex.has(key) ? "exists" : "new"
        inFile.add(key)
        const finalName = assigned.has(key) ? nextCloneName(name, assigned) : name
        assigned.add(routineNameKey(finalName))
        return { status, finalName }
    })
}

/** JSON com as chaves ordenadas (comparação sem depender da ordem das chaves). */
function stable(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`
    if (value && typeof value === "object") {
        return `{${Object.keys(value)
            .sort()
            .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
            .map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`)
            .join(",")}}`
    }
    return JSON.stringify(value ?? null)
}

const same = (a: unknown, b: unknown) => stable(a) === stable(b)
const sameSet = (a: readonly string[], b: readonly string[]) => same([...a].sort(), [...b].sort())

/**
 * O que difere entre o agente de mesmo nome no Opex e o do arquivo (só rótulos, nunca valores). Vazio = igual.
 * Os MCPs do motor Opex são comparados já resolvidos para ids.
 */
export function importChanges(current: Omit<RoutineAgentInput, "name">, incoming: Omit<RoutineAgentInput, "name">): string[] {
    const changes: string[] = []
    if (current.objective !== incoming.objective) changes.push("objetivo")
    if (current.instructions !== incoming.instructions) changes.push("instruções")
    if (current.engine !== incoming.engine) changes.push("motor")
    const opexModel = (engine: RoutineAgentInput["opex"]) => [engine.provider, engine.model, engine.variant]
    const opencodeModel = (engine: RoutineAgentInput["opencode"]) => [engine.model, engine.variant, engine.agent, engine.fallbacks ?? []]
    if (!same(opexModel(current.opex), opexModel(incoming.opex)) || !same(opencodeModel(current.opencode), opencodeModel(incoming.opencode))) changes.push("modelo")
    if (!sameSet(current.opex.enabledTools, incoming.opex.enabledTools)) changes.push("ferramentas")
    if (!sameSet(current.opex.enabledMcpServers, incoming.opex.enabledMcpServers) || !sameSet(current.opencode.enabledMcps, incoming.opencode.enabledMcps)) changes.push("MCPs")
    if (!sameSet(current.opex.enabledSkills, incoming.opex.enabledSkills) || !sameSet(current.opencode.enabledSkills, incoming.opencode.enabledSkills)) changes.push("skills")
    if ((current.opencode.httpRequests ?? false) !== (incoming.opencode.httpRequests ?? false)) changes.push("chamadas HTTP")
    if (current.confirmIrreversible !== incoming.confirmIrreversible) changes.push("confirmação")
    if (!same(current.limits, incoming.limits)) changes.push("limites")
    if (!same(current.triggers, incoming.triggers)) changes.push("gatilhos")
    return changes
}

/** Um agente do arquivo na revisão do Importar (prévia do servidor; nada é gravado). */
export interface RoutineImportItemDto {
    /** Posição no arquivo. */
    key: number
    /** Nome no arquivo. */
    name: string
    /** Nome com que o agente será criado (D2). */
    finalName: string
    status: RoutineImportStatus
    /** Agente do Opex com o mesmo nome (`exists`, ou `repeated` quando o nome também existe no Opex). */
    existing: { id: string; title: string; archived: boolean } | null
    engine: RoutineEngine
    /** "anthropic/claude-…" (Opex) ou o modelo do OpenCode no host. */
    model: string
    /** Gatilhos agendados que nascem desligados. */
    scheduledDisabled: number
    /** Tem gatilho de webhook (a URL muda: depende do id do agente novo). */
    webhook: boolean
    secretNames: string[]
    /** Diferenças em relação ao agente de mesmo nome no Opex; vazio = igual (ou sem agente de mesmo nome). */
    changes: string[]
    /** Ajustes e conferências do ambiente (MCP inexistente, skill inexistente, provedor não configurado…). */
    warnings: string[]
}

export interface RoutineImportPreviewDto {
    items: RoutineImportItemDto[]
}

export interface RoutineExportDto {
    json: string
    count: number
    /** Agentes escolhidos que ficaram fora do arquivo por não passarem nas regras do Importar (com o motivo). */
    skipped: { id: string; name: string; reason: string }[]
}

export interface RoutineImportResultDto {
    created: { id: string; name: string }[]
    failed: { key: number; name: string; message: string }[]
}

export interface RoutineImportSummary {
    selected: number
    new: number
    exists: number
    repeated: number
}

/** Contagem por situação e das marcadas (resumo do topo e "Importar N agentes"). Todos os itens são importáveis. */
export function summarizeRoutineImport(items: readonly Pick<RoutineImportItemDto, "key" | "status">[], selected: ReadonlySet<number>): RoutineImportSummary {
    const summary: RoutineImportSummary = { selected: 0, new: 0, exists: 0, repeated: 0 }
    for (const item of items) {
        summary[item.status] += 1
        if (selected.has(item.key)) summary.selected += 1
    }
    return summary
}

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Id inválido")

/** Exportar: os agentes escolhidos (1 a 200). */
export const routineExportBodySchema = z.object({
    ids: z.array(objectId).min(1, "Escolha ao menos um agente").max(ROUTINE_AGENTS_FILE_MAX, ROUTINE_FILE_MAX_MESSAGE),
})
export type RoutineExportBody = z.infer<typeof routineExportBodySchema>

/** Importar: os itens marcados, na ordem do arquivo, com o nome final mostrado na revisão. */
export const routineImportBodySchema = z
    .object({
        exportedAt: z.iso.datetime().nullable().optional(),
        /** Quantidade de agentes no arquivo (auditoria). */
        total: z.number().int().min(1).max(ROUTINE_AGENTS_FILE_MAX),
        items: z
            .array(z.object({ key: z.number().int().min(0).max(ROUTINE_AGENTS_FILE_MAX - 1), name: nameSchema, agent: fileAgentSchema }))
            .min(1, "Escolha ao menos um agente")
            .max(ROUTINE_AGENTS_FILE_MAX, ROUTINE_FILE_MAX_MESSAGE),
    })
    .superRefine((value, ctx) => value.items.forEach((item, index) => addAgentIssues(ctx, item.agent, ["items", index, "agent"])))
export type RoutineImportBody = z.infer<typeof routineImportBodySchema>
