import { z } from "zod"
import { aiProviderIdIn } from "@nandobfer/integracoes/modules/integrations/ia/ai/schemas"
import { OPEX_PROVIDER_IDS } from "@/features/opex-agent/constants"
import { CONFIDENCES, DAY_MS, EFFORTS, FINDING_CATEGORIES, FACT_READINGS, FINDING_KINDS, HOUR_MS, MAX_APPROVALS, MAX_FINDINGS, MAX_PROPOSALS, MAX_WINDOW_DAYS, MIN_WINDOW_HOURS, PROGNOSTIC_ENGINES, PROPOSAL_TYPES, RUN_STATUSES, SEVERITIES, WINDOW_PERIODS } from "./constants"

/** Contratos do Agente Prognóstico: os mesmos schemas valem na API, nos formulários e na validação do relatório. */

export const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, "Identificador inválido")

const choice = { model: z.string().trim().max(200), variant: z.string().trim().max(80).nullable() }

/** As escolhas dos dois motores ficam guardadas; só a do motor ativo é usada e validada. */
export const prognosticEngineSchema = z.object({
    engine: z.enum(PROGNOSTIC_ENGINES),
    opex: z.object({ provider: aiProviderIdIn(OPEX_PROVIDER_IDS, { error: "Escolha o provedor" }).nullable(), ...choice }),
    opencode: z.object(choice),
})
export type PrognosticEngineConfig = z.infer<typeof prognosticEngineSchema>

export const prognosticLimitsSchema = z.object({
    maxMinutes: z.number({ error: "Informe a duração" }).int("Use um número inteiro").min(1, "Mínimo de 1 minuto").max(120, "Máximo de 120 minutos"),
    maxSteps: z.number({ error: "Informe os passos" }).int("Use um número inteiro").min(2, "Mínimo de 2 passos").max(100, "Máximo de 100 passos"),
    maxTokens: z.number({ error: "Informe os tokens" }).int("Use um número inteiro").min(10_000, "Mínimo de 10 mil tokens").max(5_000_000, "Máximo de 5 milhões de tokens"),
    /** Teto obrigatório, em dólares; `null` = sem teto. */
    maxCostUsd: z.number({ error: "Informe um valor" }).positive("Informe um valor maior que zero").max(1_000, "Máximo de US$ 1.000").nullable(),
})
export type PrognosticLimits = z.infer<typeof prognosticLimitsSchema>

export const prognosticSettingsSchema = prognosticEngineSchema.extend({
    instructions: z.string().trim().max(8_000, "Máximo de 8.000 caracteres"),
    limits: prognosticLimitsSchema,
    /** Permite ler trechos dos arquivos alterados pelos PRs das entregas, na versão publicada. */
    readCode: z.boolean(),
})
export type PrognosticSettings = z.infer<typeof prognosticSettingsSchema>

export const DEFAULT_PROGNOSTIC_SETTINGS: PrognosticSettings = {
    engine: "opex",
    opex: { provider: null, model: "", variant: null },
    opencode: { model: "", variant: null },
    instructions: "",
    limits: { maxMinutes: 20, maxSteps: 30, maxTokens: 400_000, maxCostUsd: null },
    readCode: false,
}

/** Ajuste de um épico; `null` volta a usar o padrão do agente. */
export const epicSettingsSchema = z.object({ settings: prognosticSettingsSchema.nullable() })

const windowShape = {
    period: z.enum(WINDOW_PERIODS).optional(),
    from: z.iso.datetime({ offset: true, message: "Data inválida" }).optional(),
    to: z.iso.datetime({ offset: true, message: "Data inválida" }).optional(),
}

interface WindowFields {
    period?: string
    from?: string
    to?: string
}

function refineWindow({ period, from, to }: WindowFields, context: z.RefinementCtx): void {
    if (!from && !to) {
        if (!period) context.addIssue({ code: "custom", path: ["period"], message: "Escolha o período" })
        return
    }
    if (!from || !to) return context.addIssue({ code: "custom", path: [from ? "to" : "from"], message: "Informe o início e o fim" })
    const length = Date.parse(to) - Date.parse(from)
    if (length < MIN_WINDOW_HOURS * HOUR_MS) context.addIssue({ code: "custom", path: ["to"], message: `O período deve ter ao menos ${MIN_WINDOW_HOURS} horas` })
    if (length > MAX_WINDOW_DAYS * DAY_MS) context.addIssue({ code: "custom", path: ["to"], message: `Escolha no máximo ${MAX_WINDOW_DAYS} dias` })
}

const scopeShape = {
    epicId: objectIdSchema,
    /** Entregas da análise. Vazia = todas as publicadas do épico. */
    taskIds: z.array(objectIdSchema).max(100, "Escolha no máximo 100 entregas").default([]),
}

export const previewRunSchema = z.object({ ...scopeShape, ...windowShape }).superRefine(refineWindow)
export type PreviewRunInput = z.input<typeof previewRunSchema>

export const startRunSchema = z
    .object({
        /** Chave do clique: repetir o pedido devolve a mesma análise. */
        key: z.string().regex(/^[\w-]{8,80}$/, "Chave inválida"),
        ...scopeShape,
        ...windowShape,
        /** Configuração só desta análise; ausente = a do épico ou a do agente. */
        settings: prognosticSettingsSchema.optional(),
    })
    .superRefine(refineWindow)
export type StartRunInput = z.input<typeof startRunSchema>
export type StartRunData = z.output<typeof startRunSchema>

export const retryRunSchema = z.object({ key: startRunSchema.shape.key })

const csv = <T extends string>(values: readonly T[]) =>
    z
        .string()
        .max(500)
        .optional()
        .transform((value) => (value ?? "").split(",").filter((item): item is T => (values as readonly string[]).includes(item)))

export const listRunsSchema = z.object({
    epicId: objectIdSchema.optional(),
    statuses: csv(RUN_STATUSES),
    engines: csv(PROGNOSTIC_ENGINES),
    from: z.iso.date("Data inválida").optional(),
    to: z.iso.date("Data inválida").optional(),
    q: z.string().trim().max(200).optional(),
    page: z.coerce.number().int().min(1).max(500).default(1),
})
export type ListRunsInput = z.output<typeof listRunsSchema>

const text = (max: number) => z.string().trim().min(1, "Texto vazio").max(max)
const factId = z.string().regex(/^F\d{1,4}$/, "Id de fato inválido")
const factIds = z.array(factId).max(20)

export const reportFindingSchema = z.object({
    title: text(160),
    kind: z.enum(FINDING_KINDS),
    category: z.enum(FINDING_CATEGORIES),
    /** Código da entrega (`OPE-123`); `null` = o épico. */
    delivery: z.string().trim().max(40).nullable(),
    severity: z.enum(SEVERITIES),
    impact: text(800),
    /** O que os dados mostram: o Opex confere cada leitura e escreve a frase com os valores do fato. */
    facts: z.array(z.object({ id: factId, reading: z.enum(FACT_READINGS) })).min(1, "Cite ao menos um fato").max(20),
    confidence: z.enum(CONFIDENCES),
    confidenceReason: text(500),
    /** Causas possíveis: presunção, nunca fato. */
    hypotheses: z.array(text(600)).max(6).default([]),
    counterEvidence: z.array(z.object({ text: text(600), facts: factIds.default([]) })).max(6).default([]),
})
export type ReportFindingInput = z.output<typeof reportFindingSchema>

const items = (max: number, length = 300) => z.array(text(length)).max(max, `No máximo ${max} itens`)

/** O que a tarefa precisa dizer além da evidência (OPE-278). */
export const proposalBriefSchema = z.object({
    /** O que a pessoa vê e faz, passo a passo. */
    experience: items(10).min(1, "Descreva a experiência"),
    rules: items(12).default([]),
    acceptance: items(12).min(1, "Escreva ao menos um critério de aceite"),
    tests: items(10).min(1, "Escreva ao menos um teste"),
    /** Códigos de tarefas do épico que precisam estar entregues antes. Sugestão: o dono confirma. */
    dependencies: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
})
export type ProposalBrief = z.output<typeof proposalBriefSchema>

export const reportProposalSchema = z.object({
    title: text(160),
    type: z.enum(PROPOSAL_TYPES),
    /** Posições (a partir de 1) dos achados que a originaram. */
    findings: z.array(z.number().int().min(1)).min(1, "Aponte o achado de origem").max(10),
    impact: text(800),
    risk: text(600),
    effort: z.enum(EFFORTS),
    /** Resultado que dá para conferir depois. */
    expectedResult: text(800),
    /** Como reavaliar: que medição olhar e quando. */
    reassessment: text(600),
    brief: proposalBriefSchema,
})
export type ReportProposalInput = z.output<typeof reportProposalSchema>
/** Conferida à parte: sem ela a proposta continua, e o dono completa antes de aprovar. */
export const reportProposalBaseSchema = reportProposalSchema.omit({ brief: true })

/** Texto que o dono pode mudar; evidência, alvo e achados vêm da análise. */
export const proposalContentSchema = reportProposalSchema.omit({ findings: true })
export type ProposalContent = z.output<typeof proposalContentSchema>

/** Muda com o texto ou com a análise de origem: quem decide prova que viu a versão atual. */
const proposalVersion = z.string().regex(/^[a-f0-9]{16}$/, "Versão inválida")
export const editProposalSchema = z.object({ version: proposalVersion, content: proposalContentSchema })
export const discardProposalSchema = z.object({ version: proposalVersion, reason: z.string().trim().min(3, "Diga por que a proposta não serve").max(500, "Máximo de 500 caracteres") })
export type DiscardProposalInput = z.input<typeof discardProposalSchema>
export const reopenProposalSchema = z.object({ version: proposalVersion })

export const approveProposalsSchema = z.object({
    /** Chave do clique: repetir o pedido devolve a mesma operação. */
    key: startRunSchema.shape.key,
    items: z
        .array(z.object({ id: objectIdSchema, version: proposalVersion, /** Tarefas do épico que o dono confirmou como dependência. */ dependencies: z.array(objectIdSchema).max(20).default([]) }))
        .min(1, "Escolha ao menos uma proposta")
        .max(MAX_APPROVALS, `Aprove no máximo ${MAX_APPROVALS} por vez`)
        .refine((list) => new Set(list.map(({ id }) => id)).size === list.length, "Há proposta repetida"),
})
export type ApproveProposalsInput = z.input<typeof approveProposalsSchema>
export type ApproveProposalsData = z.output<typeof approveProposalsSchema>

/** Dependências marcadas, na consulta da proposta: ids separados por vírgula. */
export const proposalDependenciesSchema = z
    .string()
    .transform((value) => value.split(",").filter(Boolean))
    .pipe(z.array(objectIdSchema).max(20))

/** Moldura do relatório. Achados e propostas são conferidos um a um: um item ruim não derruba os demais. */
export const reportShellSchema = z.object({
    summary: text(1_600),
    findings: z.array(z.unknown()).max(MAX_FINDINGS, `No máximo ${MAX_FINDINGS} achados`),
    proposals: z.array(z.unknown()).max(MAX_PROPOSALS, `No máximo ${MAX_PROPOSALS} propostas`).default([]),
    limitations: z.array(text(400)).max(20).default([]),
})

/** Estrutura completa, mostrada ao agente. */
export const reportSchema = reportShellSchema.extend({
    findings: z.array(reportFindingSchema).max(MAX_FINDINGS),
    proposals: z.array(reportProposalSchema).max(MAX_PROPOSALS),
})

export const readDeliverySchema = z.object({ code: z.string().trim().min(1).max(40).describe("Código da entrega, ex.: OPE-123") }).strict()

export const readCodeSchema = z
    .object({
        code: z.string().trim().min(1).max(40).describe("Código da entrega"),
        path: z.string().trim().min(1).max(300).describe("Arquivo alterado pela entrega (read_delivery lista os caminhos)"),
        startLine: z.number().int().min(1).optional().describe("Primeira linha. Padrão: 1"),
    })
    .strict()
