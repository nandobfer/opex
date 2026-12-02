import { z } from "zod"
import { aiProviderIdSchema, aiTextProviderIdSchema } from "@nandobfer/integracoes/modules/integrations/ia/ai/schemas"
import { isAiTextProviderId, type AiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { addFallbackIssues, fallbackListSchema, type ModelChoice } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks"
import { csvList, isoDate, objectIdCsv, pageQuery } from "@/lib/list/query"
import {
    CALIBRATION_SAMPLE_DEFAULT,
    CALIBRATION_SAMPLE_MAX,
    DEFAULT_THRESHOLD,
    DEVIATION_ANSWERS,
    DEVIATION_MODES,
    EVALUATION_KINDS,
    EVALUATIONS_PAGE_LIMIT,
    EVALUATIONS_PAGE_LIMIT_MAX,
    REVIEW_OUTCOMES,
    SENTINEL_TIMEOUT_DEFAULT,
    SENTINEL_TIMEOUT_MAX,
    SENTINEL_TIMEOUT_MIN,
    TRIAGE_OUTCOMES,
} from "./constants"

const modelFields = {
    model: z.string().trim().max(200).nullable(),
    variant: z.string().trim().max(50).nullable(),
}

const topicList = z.array(z.string().trim().min(2, "Mínimo de 2 caracteres").max(120, "Até 120 caracteres")).max(30, "Até 30 temas")
const pathList = z
    .array(
        z
            .string()
            .trim()
            .min(1)
            .max(200, "Até 200 caracteres")
            .regex(/^[^\s]+$/, "Use um caminho ou padrão sem espaços (ex.: src/lib/auth/**)"),
    )
    .max(50, "Até 50 caminhos")

/**
 * Política do Sentinela numa central (o padrão global fica em `SentinelSettings.defaults`). Limiar em %:
 * nota no limiar ou acima vira decisão (plano) ou desvio (diff, quando não previsto).
 */
export const sentinelPolicySchema = z.object({
    enabled: z.boolean(),
    threshold: z.number({ error: "Informe um número" }).int("Use um número inteiro").min(0, "Mínimo 0").max(100, "Máximo 100"),
    /** Plano sem nenhuma decisão segue direto para a implementação. */
    autoApprove: z.boolean(),
    /** Temas e caminhos que sempre exigem o dono, independentemente da nota. */
    alwaysOwner: z.object({ topics: topicList, paths: pathList }),
    deviationMode: z.enum(DEVIATION_MODES),
})
export type SentinelPolicy = z.infer<typeof sentinelPolicySchema>

export const DEFAULT_SENTINEL_POLICY: SentinelPolicy = {
    enabled: true,
    threshold: DEFAULT_THRESHOLD,
    autoApprove: false,
    alwaysOwner: { topics: [], paths: [] },
    deviationMode: "pause",
}

/** Configuração da central: `inherit` usa o padrão global (Padrão global / Personalizar, como `git.inheritCi`). */
export const centralSentinelSchema = sentinelPolicySchema.extend({ inherit: z.boolean() })
export type CentralSentinel = z.infer<typeof centralSentinelSchema>
export const DEFAULT_CENTRAL_SENTINEL: CentralSentinel = { inherit: true, ...DEFAULT_SENTINEL_POLICY, alwaysOwner: { topics: [], paths: [] } }

export type SentinelModelPart = "writer" | "scorer"

/** Um modelo da corrente do Sentinela (o principal ou um fallback, D12). */
export interface SentinelModelRef {
    provider: AiProviderId
    model: string
    variant: string | null
}

/** Separa `provedor/modelo` no PRIMEIRO `/` (ids do Vercel AI Gateway têm `/` depois do provedor). */
export function splitModelRef(id: string): { provider: string; model: string } | null {
    const at = id.indexOf("/")
    if (at <= 0 || at === id.length - 1) return null
    return { provider: id.slice(0, at), model: id.slice(at + 1) }
}

/**
 * Provedores aceitos nos fallbacks de cada parte (D12, dono em 01/12/2026): o redator só modelos de texto; a nota
 * também o JEV. O OpenCode de sessão fica fora das duas listas (motor separado).
 */
export function fallbackProviderAllowed(part: SentinelModelPart, provider: string): boolean {
    if (provider === "opencode") return false
    if (part === "scorer" && provider === "jev") return true
    return isAiTextProviderId(provider)
}

export const FALLBACK_PROVIDER_MESSAGE = "Provedor não permitido para este modelo"

/** `provedor/modelo` do modelo principal de uma parte (ou `null` sem modelo). */
const primaryChoice = (config: { provider: string | null; model: string | null; variant: string | null }) => ({ model: config.provider && config.model ? `${config.provider}/${config.model}` : null, variant: config.variant })

function addProviderIssues(ctx: z.RefinementCtx, part: SentinelModelPart, list: readonly ModelChoice[]): void {
    list.forEach((item, index) => {
        const ref = splitModelRef(item.model)
        if (!ref || !fallbackProviderAllowed(part, ref.provider)) ctx.addIssue({ code: "custom", path: [part, "fallbacks", index, "model"], message: FALLBACK_PROVIDER_MESSAGE })
    })
}

/** Configuração do Agente Sentinela (aba de `/integracoes/ia`) — o mesmo schema na tela e na API. */
export const sentinelSettingsSchema = z
    .object({
        enabled: z.boolean(),
        /**
         * Redator: divide o plano em itens, redige os cards de decisão e explica os desvios (OPE-238; modelo de texto). `fallbacks` (D12): até 5
         * modelos `provedor/modelo`, tentados em ordem quando o anterior falha no provedor. Só no padrão global.
         */
        writer: z.object({ provider: aiTextProviderIdSchema.nullable(), ...modelFields, fallbacks: fallbackListSchema }),
        /** Quem dá a nota: JEV (perguntas tipadas) ou qualquer modelo de texto (JSON); fallbacks aceitam os dois (D12c). */
        scorer: z.object({ provider: aiProviderIdSchema.nullable(), ...modelFields, fallbacks: fallbackListSchema }),
        instructions: z.string().trim().max(8000, "Até 8.000 caracteres"),
        timeoutSeconds: z
            .number({ error: "Informe um número" })
            .int("Use um número inteiro")
            .min(SENTINEL_TIMEOUT_MIN, `Mínimo ${SENTINEL_TIMEOUT_MIN}`)
            .max(SENTINEL_TIMEOUT_MAX, `Máximo ${SENTINEL_TIMEOUT_MAX}`),
        /** Padrão de todas as centrais (cada central herda ou personaliza). */
        defaults: sentinelPolicySchema,
    })
    .superRefine((value, ctx) => {
        if (value.writer.provider && !value.writer.model) ctx.addIssue({ code: "custom", path: ["writer", "model"], message: "Selecione o modelo" })
        if (value.scorer.provider && !value.scorer.model) ctx.addIssue({ code: "custom", path: ["scorer", "model"], message: "Selecione o modelo" })
        for (const part of ["writer", "scorer"] as const) {
            addFallbackIssues(ctx, value[part].fallbacks, primaryChoice(value[part]), [part, "fallbacks"])
            addProviderIssues(ctx, part, value[part].fallbacks)
        }
        if (!value.enabled) return
        if (!value.writer.provider) ctx.addIssue({ code: "custom", path: ["writer", "provider"], message: "Escolha o provedor do redator" })
        if (!value.scorer.provider) ctx.addIssue({ code: "custom", path: ["scorer", "provider"], message: "Escolha quem dá a nota" })
    })
export type SentinelSettings = z.infer<typeof sentinelSettingsSchema>

export const DEFAULT_SENTINEL_SETTINGS: SentinelSettings = {
    enabled: false,
    writer: { provider: null, model: null, variant: null, fallbacks: [] },
    scorer: { provider: null, model: null, variant: null, fallbacks: [] },
    instructions: "",
    timeoutSeconds: SENTINEL_TIMEOUT_DEFAULT,
    defaults: DEFAULT_SENTINEL_POLICY,
}

/** Configuração salva antes de um campo novo existir recebe o padrão dele antes de validar. */
export function withSentinelDefaults(saved: unknown): unknown {
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return saved
    const value = saved as Partial<SentinelSettings>
    const defaults = DEFAULT_SENTINEL_SETTINGS
    const policy = { ...defaults.defaults, ...(value.defaults ?? {}) }
    return {
        ...defaults,
        ...value,
        // Configuração salva antes dos fallbacks (D12): lista vazia.
        writer: { ...defaults.writer, ...(value.writer ?? {}), fallbacks: value.writer?.fallbacks ?? [] },
        scorer: { ...defaults.scorer, ...(value.scorer ?? {}), fallbacks: value.scorer?.fallbacks ?? [] },
        defaults: { ...policy, alwaysOwner: { ...defaults.defaults.alwaysOwner, ...(policy.alwaysOwner ?? {}) } },
    }
}

/**
 * Corrente de modelos de uma parte (D12): o principal seguido dos fallbacks, sem repetidos e sem os que não são
 * aceitos naquela parte. Vazia sem o modelo principal (a disponibilidade continua exigindo o principal).
 */
export function sentinelModelChain(settings: Pick<SentinelSettings, SentinelModelPart>, part: SentinelModelPart): SentinelModelRef[] {
    const config = settings[part]
    if (!config.provider || !config.model) return []
    const chain: SentinelModelRef[] = [{ provider: config.provider as AiProviderId, model: config.model, variant: config.variant ?? null }]
    for (const item of config.fallbacks ?? []) {
        const ref = splitModelRef(item.model)
        if (!ref || !fallbackProviderAllowed(part, ref.provider)) continue
        const entry: SentinelModelRef = { provider: ref.provider as AiProviderId, model: ref.model, variant: item.variant ?? null }
        if (chain.some((known) => known.provider === entry.provider && known.model === entry.model && known.variant === entry.variant)) continue
        chain.push(entry)
    }
    return chain
}

export const modelRefLabel = (ref: Pick<SentinelModelRef, "provider" | "model" | "variant">) => `${ref.provider}/${ref.model}${ref.variant ? ` (${ref.variant})` : ""}`

/** Configuração da central salva antes do Sentinela (ou incompleta): herda o padrão global. */
export function withCentralSentinelDefaults(saved: unknown): CentralSentinel {
    const parsed = centralSentinelSchema.safeParse(saved && typeof saved === "object" ? { ...DEFAULT_CENTRAL_SENTINEL, ...(saved as object) } : DEFAULT_CENTRAL_SENTINEL)
    return parsed.success ? parsed.data : { ...DEFAULT_CENTRAL_SENTINEL }
}

const answerText = z.string().trim().max(4000, "Até 4.000 caracteres")

/** Resposta de uma decisão do plano (escolha única/múltipla pelos ids, "Outra resposta" ou resposta livre). */
export const decisionAnswerSchema = z
    .object({
        optionIds: z.array(z.string().trim().min(1).max(40)).max(20),
        otherText: answerText.nullable(),
        freeText: answerText.nullable(),
    })
    .superRefine((value, ctx) => {
        if (!value.optionIds.length && !value.otherText && !value.freeText) ctx.addIssue({ code: "custom", path: ["optionIds"], message: "Escolha uma opção ou escreva a resposta" })
    })
export type DecisionAnswerInput = z.infer<typeof decisionAnswerSchema>

/** Resposta de um desvio (D10): manter, reverter ao plano ou outra resposta (com texto). */
export const deviationAnswerSchema = z
    .object({ answer: z.enum(DEVIATION_ANSWERS), text: answerText.nullable() })
    .superRefine((value, ctx) => {
        if (value.answer === "other" && !value.text) ctx.addIssue({ code: "custom", path: ["text"], message: "Descreva o que fazer com esta mudança" })
    })
export type DeviationAnswerInput = z.infer<typeof deviationAnswerSchema>

/** "Aprovar e seguir": todos os desvios (sem corpo) ou só os escolhidos (marcados como "Manter"). */
export const sentinelApproveSchema = z.object({ deviationIds: z.array(z.string().trim().min(1).max(40)).max(200).optional() })
export type SentinelApproveInput = z.infer<typeof sentinelApproveSchema>

/** Nova calibração: tamanho da amostra e o que calibrar. */
export const calibrationStartSchema = z
    .object({
        sampleSize: z.number({ error: "Informe um número" }).int("Use um número inteiro").min(1, "Mínimo 1").max(CALIBRATION_SAMPLE_MAX, `Máximo ${CALIBRATION_SAMPLE_MAX}`),
        plans: z.boolean(),
        deviations: z.boolean(),
    })
    .superRefine((value, ctx) => {
        if (!value.plans && !value.deviations) ctx.addIssue({ code: "custom", path: ["plans"], message: "Escolha planos, desvios ou os dois" })
    })
export type CalibrationStartInput = z.infer<typeof calibrationStartSchema>
export const DEFAULT_CALIBRATION_START: CalibrationStartInput = { sampleSize: CALIBRATION_SAMPLE_DEFAULT, plans: true, deviations: true }

export const applyThresholdSchema = z.object({ threshold: z.number().int().min(0).max(100) })

/** `GET /api/sentinel/evaluations` — filtros e página (listas em CSV, datas ISO). */
export const evaluationListQuerySchema = z.object({
    q: z.string().trim().max(200).optional().transform((value) => value ?? ""),
    kinds: csvList.pipe(z.array(z.enum(EVALUATION_KINDS)).max(EVALUATION_KINDS.length)),
    outcomes: csvList.pipe(z.array(z.enum([...TRIAGE_OUTCOMES, ...REVIEW_OUTCOMES])).max(TRIAGE_OUTCOMES.length + REVIEW_OUTCOMES.length)),
    centrals: objectIdCsv("Central"),
    from: isoDate.optional(),
    to: isoDate.optional(),
    ...pageQuery(EVALUATIONS_PAGE_LIMIT, EVALUATIONS_PAGE_LIMIT_MAX),
})
export type EvaluationListQuery = z.infer<typeof evaluationListQuerySchema>
