import { z } from "zod"
import { OBSERVABILITY_ENVIRONMENTS, OBSERVABILITY_PERIODS, OBSERVABILITY_QUERIES } from "./constants"
import { FEATURE_ID } from "./metric-types"

/** Contratos da observabilidade: os mesmos schemas valem na tela, na API, nas ferramentas dos agentes e no MCP. */

export const observabilityProjectSchema = z.string().regex(/^[a-z0-9-]{1,60}$/, "Projeto inválido")
const operationName = z.string().regex(/^[\w.:<>{}/-]{1,100}$/, "Operação inválida")
const releaseId = z.string().regex(/^[\w.+-]{1,80}$/, "Versão inválida")
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Identificador inválido")
const instant = z.iso.datetime({ offset: true, message: "Data inválida" })
const list = <T extends z.ZodType>(item: T) => z.array(item).max(50, "Escolha no máximo 50 itens").optional()

/** Filtros comuns. Listas vazias ou ausentes não filtram. */
export const observabilityFiltersSchema = z.object({
    project: observabilityProjectSchema.optional().describe("Id do projeto (ex.: opex). Obrigatório em todas as consultas, menos projects."),
    environment: z.enum(OBSERVABILITY_ENVIRONMENTS).optional().describe("Padrão: production"),
    period: z.enum(OBSERVABILITY_PERIODS).optional().describe("Período até agora. Padrão: 7d. Ignorado quando from e to são informados."),
    from: instant.optional().describe("Início (ISO 8601). Os totais são por hora cheia: a janela da resposta diz o que entrou"),
    to: instant.optional().describe("Fim (ISO 8601)"),
    releases: list(releaseId).describe("Ids de versão (associations e overview os devolvem)"),
    features: list(z.string().regex(FEATURE_ID, "Funcionalidade inválida")).describe("Funcionalidades (campo feature das operações)"),
    operations: list(operationName).describe("Nomes de operação"),
    tasks: list(objectId).describe("Ids de tarefa: só as operações confirmadas, nas versões em que a entrega esteve no ar"),
    epics: list(objectId).describe("Ids da tarefa principal do épico: soma as entregas dele sem repetir operação compartilhada"),
})

export const observabilityReadSchema = observabilityFiltersSchema
    .extend({
        query: z.enum(OBSERVABILITY_QUERIES),
        resolution: z.enum(["hour", "day"]).optional().describe("series: tamanho de cada ponto. Padrão: hora até 7 dias, dia acima disso"),
        compareBy: z.enum(["period", "release"]).optional().describe("compare: com o período anterior (padrão) ou entre duas versões"),
        a: releaseId.optional().describe("compare por release: versão de referência"),
        b: releaseId.optional().describe("compare por release: versão comparada"),
        kind: z.enum(["error", "slow"]).optional().describe("evidence: só erros ou só lentas"),
        page: z.coerce.number().int().min(1).max(200).optional().describe("evidence e associations: página, a partir de 1"),
    })
    .strict()
    .superRefine((input, context) => {
        if (input.query !== "projects" && !input.project) context.addIssue({ code: "custom", path: ["project"], message: "Informe o projeto" })
        if (Boolean(input.from) !== Boolean(input.to)) context.addIssue({ code: "custom", path: ["to"], message: "Informe o início e o fim do período" })
        if (input.query === "compare" && input.compareBy === "release" && (!input.a || !input.b || input.a === input.b)) context.addIssue({ code: "custom", path: ["b"], message: "Escolha duas versões diferentes" })
    })
export type ObservabilityReadInput = z.infer<typeof observabilityReadSchema>
export const READ_LIST_KEYS = ["releases", "features", "operations", "tasks", "epics"] as const

/** Decisão do dono. `null` desfaz a anterior e mantém o histórico. */
export const operationLinkSchema = z
    .object({
        project: observabilityProjectSchema,
        operation: operationName,
        taskId: objectId,
        state: z.enum(["confirmed", "rejected"]).nullable(),
        origin: z.enum(["manual", "hypothesis"]).default("manual"),
    })
    .strict()
export type OperationLinkInput = z.input<typeof operationLinkSchema>

export const observabilityGrantSchema = z
    .object({
        projects: z.array(observabilityProjectSchema).min(1).max(50),
        environments: z.array(z.enum(OBSERVABILITY_ENVIRONMENTS)).min(1).default(["production"]),
        from: instant,
        to: instant,
        /** Validade do acesso, em minutos. */
        ttlMinutes: z.number().int().min(1).max(24 * 60),
        issuedBy: z.string().min(1).max(80),
    })
    .strict()
    .refine(({ from, to }) => Date.parse(to) > Date.parse(from), { path: ["to"], message: "O fim deve ser depois do início" })
export type ObservabilityGrantInput = z.input<typeof observabilityGrantSchema>
