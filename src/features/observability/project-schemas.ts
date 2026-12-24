import { z } from "zod"
import { isSdkMetric, METRIC_LAYERS, METRIC_OUTCOMES, SDK_GROUP } from "./metric-types"
import { observabilityProjectSchema } from "./schemas"

/**
 * Cadastro dos projetos (OPE-283): os mesmos schemas valem no formulário, na API e nas ferramentas dos agentes. Só nomes de
 * métricas e de labels entram aqui: não existe campo de consulta, e um campo a mais é recusado.
 */

export const MAX_GROUPS = 12
export const MAX_LABEL_VALUES = 100

const metricName = z
    .string()
    .trim()
    .min(1, "Escolha a métrica")
    .regex(/^[a-zA-Z_:][a-zA-Z0-9_:]{0,120}$/, "Informe só o nome da métrica: letras, números e _")
    .refine((name) => !isSdkMetric(name), "As métricas do SDK são reconhecidas sozinhas e não entram no mapeamento")
const labelName = z
    .string()
    .trim()
    .min(1, "Escolha o rótulo")
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,60}$/, "Informe só o nome do rótulo: letras, números e _")
const labelValue = z.string().min(1, "Informe o valor").max(120, "Valor longo demais")
const shortText = (message: string) => z.string().trim().min(1, message).max(60, "Use até 60 caracteres")

const outcomeSchema = z.enum(METRIC_OUTCOMES, "Escolha o que este valor significa")
const counterSchema = z.strictObject({
    metric: metricName.describe("Contador acumulado (termina em _total ou _count)"),
    outcomeLabel: labelName.nullable().default(null).describe("Rótulo com o resultado. Nulo = sem rótulo de resultado"),
    outcomes: z
        .array(z.strictObject({ value: labelValue, outcome: outcomeSchema }))
        .max(MAX_LABEL_VALUES, `Classifique até ${MAX_LABEL_VALUES} valores`)
        .default([])
        .describe("O que cada valor de outcomeLabel significa. Um valor fora da lista conta como erro não identificado"),
    outcome: outcomeSchema.nullable().default(null).describe("Sem outcomeLabel: resultado de tudo o que este contador conta. Nulo = o projeto não informa"),
})

export const operationNameSchema = z.strictObject({
    value: labelValue.describe("Valor do rótulo da operação"),
    label: shortText("Informe o nome").describe("Nome exibido"),
    feature: shortText("Informe a funcionalidade").describe("Funcionalidade exibida (ex.: Tarefas)"),
})
const names = z.array(operationNameSchema).max(MAX_LABEL_VALUES, `Nomeie até ${MAX_LABEL_VALUES} operações`).default([])

export const metricGroupSchema = z
    .strictObject({
        id: z
            .string()
            .regex(/^[a-z][a-z0-9]{0,19}$/, "Grupo inválido")
            .refine((id) => id !== SDK_GROUP, "Grupo reservado")
            .nullable()
            .default(null)
            .describe("Id de um grupo que já existe. Nulo = grupo novo (o servidor gera)"),
        layer: z.enum(METRIC_LAYERS).describe("operation = ação do produto; request = chamada HTTP"),
        operationLabel: labelName.nullable().default(null).describe("Rótulo que separa as operações. Nulo = uma operação só"),
        single: z
            .string()
            .regex(/^[\w-]{1,40}$/, "Use letras, números e _")
            .nullable()
            .default(null)
            .describe("Id da operação única, quando não há operationLabel"),
        total: counterSchema,
        failures: counterSchema.nullable().default(null).describe("Contador só das falhas, já incluídas no total"),
        histogram: metricName.nullable().default(null).describe("Nome-base do histograma de duração em segundos (sem _bucket)"),
        durationSum: metricName.nullable().default(null).describe("Soma das durações em segundos, quando não há histograma"),
        names,
    })
    .superRefine((group, context) => {
        const issue = (path: (string | number)[], message: string) => context.addIssue({ code: "custom", path, message })
        if (group.histogram && group.durationSum) issue(["durationSum"], "Escolha o histograma ou a soma das durações")
        if (group.failures && group.failures.metric === group.total.metric) issue(["failures", "metric"], "Escolha uma métrica diferente do total")
        if (group.failures && !group.failures.outcomeLabel && !group.failures.outcome) issue(["failures", "outcome"], "Diga o que esta métrica conta")
        for (const field of ["total", "failures"] as const) {
            const counter = group[field]
            if (!counter) continue
            if (counter.outcomeLabel && counter.outcomeLabel === group.operationLabel) issue([field, "outcomeLabel"], "Este rótulo já separa as operações")
            if (new Set(counter.outcomes.map(({ value }) => value)).size < counter.outcomes.length) issue([field, "outcomes"], "Há um valor repetido")
        }
        if (new Set(group.names.map(({ value }) => value)).size < group.names.length) issue(["names"], "Há uma operação repetida")
    })
export type MetricGroupInput = z.input<typeof metricGroupSchema>
export type MetricGroupOutput = z.output<typeof metricGroupSchema>

const groupsSchema = z
    .array(metricGroupSchema)
    .max(MAX_GROUPS, `Use até ${MAX_GROUPS} grupos de métricas`)
    .superRefine((groups, context) => {
        const seen = new Set<string>()
        const ids = new Set<string>()
        groups.forEach((group, index) => {
            for (const [field, metric] of [["total", group.total.metric], ["failures", group.failures?.metric]] as const) {
                if (!metric) continue
                if (seen.has(metric)) context.addIssue({ code: "custom", path: [index, field, "metric"], message: "Esta métrica já está em outro grupo: contaria em dobro" })
                seen.add(metric)
            }
            if (group.id && ids.has(group.id)) context.addIssue({ code: "custom", path: [index, "id"], message: "Grupo repetido" })
            if (group.id) ids.add(group.id)
        })
    })

export const repositorySchema = z
    .string()
    .trim()
    .regex(/^[\w-]{1,39}\/[\w.-]{1,100}$/, "Use o formato dono/repositório")

const fields = {
    name: shortText("Informe o nome do projeto").describe("Nome exibido"),
    websiteId: z
        .string()
        .regex(/^[\w-]{1,60}$/, "Site inválido")
        .nullable()
        .describe("Id do site no Umami. Nulo = sem site"),
    environmentId: z
        .string()
        .regex(/^[a-f0-9]{24}$/i, "Ambiente inválido")
        .nullable()
        .describe("Id do ambiente do Opex que publica o projeto (dá as versões). Nulo = sem ambiente"),
    repository: repositorySchema.nullable().describe("Repositório dono/nome (dá as entregas de cada versão). Nulo = sem repositório"),
    groups: groupsSchema.describe("Mapeamento completo das métricas próprias do projeto. As do SDK não entram"),
    sdkNames: names.describe("Nomes exibidos das operações do SDK"),
}

/** Formulário: todos os campos sempre presentes. */
export const observabilityProjectFormSchema = z.strictObject({ project: observabilityProjectSchema, ...fields })
export type ObservabilityProjectForm = z.input<typeof observabilityProjectFormSchema>
export type ObservabilityProjectValues = z.output<typeof observabilityProjectFormSchema>

export const createObservabilityProjectSchema = z.strictObject({
    project: observabilityProjectSchema.describe("Label project do alvo no Prometheus. Não muda depois"),
    name: fields.name,
    websiteId: fields.websiteId.default(null),
    environmentId: fields.environmentId.default(null),
    repository: fields.repository.default(null),
    groups: fields.groups.default([]),
    sdkNames: fields.sdkNames,
})
export type CreateObservabilityProjectInput = z.input<typeof createObservabilityProjectSchema>
export type CreateObservabilityProjectValues = z.output<typeof createObservabilityProjectSchema>

export const projectVersionSchema = z.number().int().min(1).describe("version lida antes de editar. Se o projeto mudou depois, a gravação é recusada")

/** Só os campos enviados mudam. */
export const updateObservabilityProjectSchema = z.strictObject({
    version: projectVersionSchema,
    name: fields.name.optional(),
    websiteId: fields.websiteId.optional(),
    environmentId: fields.environmentId.optional(),
    repository: fields.repository.optional(),
    groups: fields.groups.optional(),
    sdkNames: z.array(operationNameSchema).max(MAX_LABEL_VALUES).optional().describe("Nomes exibidos das operações do SDK"),
})
export type UpdateObservabilityProjectInput = z.input<typeof updateObservabilityProjectSchema>
export type UpdateObservabilityProjectValues = z.output<typeof updateObservabilityProjectSchema>

export const projectVersionBodySchema = z.strictObject({ version: projectVersionSchema })

export const CHECK_PARTS = ["prometheus", "umami", "releases"] as const
export type CheckPart = (typeof CHECK_PARTS)[number]

/** Conferência antes de salvar: nada é gravado. */
export const checkObservabilityProjectSchema = z.strictObject({
    project: observabilityProjectSchema,
    websiteId: fields.websiteId.default(null),
    environmentId: fields.environmentId.default(null),
    repository: fields.repository.default(null),
    groups: fields.groups.default([]),
    parts: z.array(z.enum(CHECK_PARTS)).min(1).default([...CHECK_PARTS]).describe("O que conferir. Padrão: tudo"),
})
export type CheckObservabilityProjectInput = z.input<typeof checkObservabilityProjectSchema>
export type CheckObservabilityProjectValues = z.output<typeof checkObservabilityProjectSchema>

/** Sem `project`, os alvos e os sites; com ele, também as métricas que ele expõe. */
export const observabilitySourcesSchema = z.strictObject({
    project: observabilityProjectSchema.optional().describe("Com um projeto, lista também as métricas que ele expõe, com rótulos e valores, e um mapeamento sugerido"),
})
