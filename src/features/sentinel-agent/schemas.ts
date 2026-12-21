import { z } from "zod"
import { aiProviderIdSchema, aiTextProviderIdSchema } from "@nandobfer/integracoes/modules/integrations/ia/ai/schemas"
import { isAiDecisionProviderId, isAiTextProviderId, type AiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { addFallbackIssues, fallbackListSchema, type ModelChoice } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks"
import { csvList, isoDate, objectIdCsv, pageQuery } from "@/lib/list/query"
import { splitModelRef } from "@/features/ai/model-ref"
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
    SENTINEL_EXECUTIONS,
    SENTINEL_TIMEOUT_DEFAULT,
    SENTINEL_TIMEOUT_MAX,
    SENTINEL_TIMEOUT_MIN,
    TRIAGE_OUTCOMES,
    type SentinelExecution,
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

const thresholdSchema = z.number({ error: "Informe um número" }).int("Use um número inteiro").min(0, "Mínimo 0").max(100, "Máximo 100")

/**
 * Ativação e limiar de UMA execução (OPE-248). Limiar em %: nota no limiar ou acima vira decisão (triagem) ou desvio
 * (conferência, quando não decorre do que foi decidido).
 */
export const executionPolicySchema = z.object({ enabled: z.boolean(), threshold: thresholdSchema })
export type ExecutionPolicy = z.infer<typeof executionPolicySchema>

/**
 * Política do Sentinela numa central (o padrão global fica em `SentinelSettings.defaults`). `enabled` liga o agente
 * na central; `triage`/`review` ligam cada execução e trazem o limiar dela (OPE-248).
 */
export const sentinelPolicySchema = z.object({
    enabled: z.boolean(),
    triage: executionPolicySchema,
    review: executionPolicySchema,
    /** Plano sem nenhuma decisão segue direto para a implementação. */
    autoApprove: z.boolean(),
    /** Temas e caminhos que sempre exigem o dono, independentemente da nota. */
    alwaysOwner: z.object({ topics: topicList, paths: pathList }),
    deviationMode: z.enum(DEVIATION_MODES),
})
export type SentinelPolicy = z.infer<typeof sentinelPolicySchema>

export const DEFAULT_EXECUTION_POLICY: ExecutionPolicy = { enabled: true, threshold: DEFAULT_THRESHOLD }

export const DEFAULT_SENTINEL_POLICY: SentinelPolicy = {
    enabled: true,
    triage: { ...DEFAULT_EXECUTION_POLICY },
    review: { ...DEFAULT_EXECUTION_POLICY },
    autoApprove: false,
    alwaysOwner: { topics: [], paths: [] },
    deviationMode: "pause",
}

/** Política que uma avaliação usa: a da central, com o limiar da execução já resolvido. */
export type SentinelRunPolicy = Pick<SentinelPolicy, "autoApprove" | "alwaysOwner" | "deviationMode"> & { threshold: number }

/** Execução na central (D3 da OPE-248): `inherit` usa a ativação e o limiar do padrão global daquela execução. */
export const centralExecutionPolicySchema = executionPolicySchema.extend({ inherit: z.boolean() })
export type CentralExecutionPolicy = z.infer<typeof centralExecutionPolicySchema>

/** Configuração da central: `inherit` usa o padrão global (Padrão global / Personalizar, como `git.inheritCi`). */
export const centralSentinelSchema = sentinelPolicySchema.extend({ inherit: z.boolean(), triage: centralExecutionPolicySchema, review: centralExecutionPolicySchema })
export type CentralSentinel = z.infer<typeof centralSentinelSchema>
export const DEFAULT_CENTRAL_SENTINEL: CentralSentinel = {
    inherit: true,
    ...DEFAULT_SENTINEL_POLICY,
    triage: { inherit: true, ...DEFAULT_EXECUTION_POLICY },
    review: { inherit: true, ...DEFAULT_EXECUTION_POLICY },
    alwaysOwner: { topics: [], paths: [] },
}

export type SentinelModelPart = "writer" | "scorer"

/** Modalidade do modelo (OPE-268): texto (`streamAi`) ou decisão (`decide`, perguntas tipadas com probabilidade). */
export const MODEL_MODALITIES = ["text", "decision"] as const
export type ModelModality = (typeof MODEL_MODALITIES)[number]

/** Modalidades oferecidas a quem dá a nota (o redator só texto). */
export const SCORER_MODALITIES: readonly ModelModality[] = MODEL_MODALITIES

/** Um modelo da corrente do Sentinela (o principal ou um fallback, D12). */
export interface SentinelModelRef {
    provider: AiProviderId
    model: string
    variant: string | null
    modality: ModelModality
}

/** O JEV só tem modelos de decisão: sem marcação (configuração de antes da OPE-268), vale decisão. */
export const modalityOf = (provider: string, modality: string | null | undefined): ModelModality => (provider === "jev" || modality === "decision" ? "decision" : "text")

/** Separa `provedor/modelo` no PRIMEIRO `/` (ids do Vercel AI Gateway têm `/` depois do provedor). */
export { splitModelRef }

/**
 * Provedores aceitos em cada parte (D12, dono em 01/12/2026; OPE-268): o redator só modelos de texto; a nota também
 * modelos de decisão, nos provedores que os têm (Gemini, OpenAI, Vercel AI Gateway, JEV). Sem `modality`, vale a
 * lista de provedores da parte (o seletor de provedor). O OpenCode de sessão fica fora (motor separado).
 */
export function fallbackProviderAllowed(part: SentinelModelPart, provider: string, modality?: ModelModality | null): boolean {
    if (provider === "opencode") return false
    if (part === "writer") return modality !== "decision" && isAiTextProviderId(provider)
    if (modality === undefined || modality === null) return isAiTextProviderId(provider) || isAiDecisionProviderId(provider)
    return modalityOf(provider, modality) === "decision" ? isAiDecisionProviderId(provider) : isAiTextProviderId(provider)
}

export const FALLBACK_PROVIDER_MESSAGE = "Provedor não permitido para este modelo"

/** Modelo principal: decisão só nos provedores que têm modelos de decisão (os provedores do principal são os de antes). */
export const primaryModalityAllowed = (provider: string, modality: ModelModality) => modality !== "decision" || isAiDecisionProviderId(provider)

/** `provedor/modelo` do modelo principal de uma parte (ou `null` sem modelo). */
const primaryChoice = (config: { provider: string | null; model: string | null; variant: string | null }) => ({ model: config.provider && config.model ? `${config.provider}/${config.model}` : null, variant: config.variant })

function addProviderIssues(ctx: z.RefinementCtx, path: (string | number)[], part: SentinelModelPart, list: readonly ModelChoice[]): void {
    list.forEach((item, index) => {
        const ref = splitModelRef(item.model)
        if (!ref || !fallbackProviderAllowed(part, ref.provider, part === "scorer" ? modalityOf(ref.provider, item.modality) : item.modality ?? "text")) {
            ctx.addIssue({ code: "custom", path: [...path, part, "fallbacks", index, "model"], message: `${FALLBACK_PROVIDER_MESSAGE} (fallback ${index + 1})` })
        }
    })
}

const timeoutSchema = z
    .number({ error: "Informe um número" })
    .int("Use um número inteiro")
    .min(SENTINEL_TIMEOUT_MIN, `Mínimo ${SENTINEL_TIMEOUT_MIN}`)
    .max(SENTINEL_TIMEOUT_MAX, `Máximo ${SENTINEL_TIMEOUT_MAX}`)

const instructionsSchema = z.string().trim().max(8000, "Até 8.000 caracteres")

/**
 * Modelos e prazo de UMA execução (OPE-248): o redator (divide o plano, redige os cards e explica os desvios —
 * OPE-238; modelo de texto), quem dá a nota (JEV ou modelo de texto), os fallbacks de cada um (D12: até 5 modelos
 * `provedor/modelo`, tentados em ordem quando o anterior falha no provedor), o tempo máximo por chamada e as
 * instruções próprias da execução (D2, somadas às gerais).
 */
export const sentinelExecutionSchema = z.object({
    writer: z.object({ provider: aiTextProviderIdSchema.nullable(), ...modelFields, fallbacks: fallbackListSchema }),
    /** `modality` (OPE-268): o modelo principal da nota é de texto ou de decisão (ausente = texto; o JEV é sempre decisão). */
    scorer: z.object({ provider: aiProviderIdSchema.nullable(), ...modelFields, modality: z.enum(MODEL_MODALITIES).optional(), fallbacks: fallbackListSchema }),
    timeoutSeconds: timeoutSchema,
    instructions: instructionsSchema,
})
export type SentinelExecutionSettings = z.infer<typeof sentinelExecutionSchema>

/**
 * O que uma avaliação usa (o motor recebe só isto): os modelos e o prazo da execução e as instruções já somadas
 * (gerais + da execução). Nenhuma configuração de uma execução vaza para a outra.
 */
export type SentinelRunSettings = SentinelExecutionSettings

function addExecutionIssues(ctx: z.RefinementCtx, execution: SentinelExecution, value: SentinelExecutionSettings, required: boolean): void {
    if (value.writer.provider && !value.writer.model) ctx.addIssue({ code: "custom", path: [execution, "writer", "model"], message: "Selecione o modelo" })
    if (value.scorer.provider && !value.scorer.model) ctx.addIssue({ code: "custom", path: [execution, "scorer", "model"], message: "Selecione o modelo" })
    if (value.scorer.provider && !primaryModalityAllowed(value.scorer.provider, modalityOf(value.scorer.provider, value.scorer.modality))) {
        ctx.addIssue({ code: "custom", path: [execution, "scorer", "model"], message: "Este provedor não tem modelo desta modalidade" })
    }
    for (const part of ["writer", "scorer"] as const) {
        addFallbackIssues(ctx, value[part].fallbacks, part === "scorer" ? scorerPrimaryChoice(value.scorer) : primaryChoice(value[part]), [execution, part, "fallbacks"])
        addProviderIssues(ctx, [execution], part, value[part].fallbacks)
    }
    if (!required) return
    if (!value.writer.provider) ctx.addIssue({ code: "custom", path: [execution, "writer", "provider"], message: "Escolha o provedor do redator" })
    if (!value.scorer.provider) ctx.addIssue({ code: "custom", path: [execution, "scorer", "provider"], message: "Escolha quem dá a nota" })
}

/** Configuração do Agente Sentinela (aba de `/integracoes/ia`) — o mesmo schema na tela e na API. */
export const sentinelSettingsSchema = z
    .object({
        enabled: z.boolean(),
        /** Instruções gerais: valem nas duas execuções (antes das próprias de cada uma). */
        instructions: instructionsSchema,
        triage: sentinelExecutionSchema,
        review: sentinelExecutionSchema,
        /** Padrão de todas as centrais (cada central herda ou personaliza). */
        defaults: sentinelPolicySchema,
    })
    .superRefine((value, ctx) => {
        // Cada execução valida no próprio bloco; os modelos só são obrigatórios na execução ligada (OPE-248).
        for (const execution of SENTINEL_EXECUTIONS) addExecutionIssues(ctx, execution, value[execution], value.enabled && value.defaults.enabled && value.defaults[execution].enabled)
    })
export type SentinelSettings = z.infer<typeof sentinelSettingsSchema>

/** Revisão da configuração que o formulário carregou, enviada junto no salvar (`null`: documento sem revisão). */
export const sentinelSaveRevisionSchema = z.object({ revision: z.number().int().nullable() })

const emptyModel = { provider: null, model: null, variant: null, fallbacks: [] }
const emptyScorer = { ...emptyModel, modality: "text" as const }

export const DEFAULT_EXECUTION_SETTINGS: SentinelExecutionSettings = { writer: { ...emptyModel }, scorer: { ...emptyScorer }, timeoutSeconds: SENTINEL_TIMEOUT_DEFAULT, instructions: "" }

export const DEFAULT_SENTINEL_SETTINGS: SentinelSettings = {
    enabled: false,
    instructions: "",
    triage: { ...DEFAULT_EXECUTION_SETTINGS, writer: { ...emptyModel }, scorer: { ...emptyScorer } },
    review: { ...DEFAULT_EXECUTION_SETTINGS, writer: { ...emptyModel }, scorer: { ...emptyScorer } },
    defaults: DEFAULT_SENTINEL_POLICY,
}

type Loose = Record<string, unknown>
const objectOf = (value: unknown): Loose | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Loose) : null)
const modelOf = (value: unknown) => {
    const model = objectOf(value) ?? {}
    return { ...emptyModel, ...model, fallbacks: Array.isArray(model.fallbacks) ? model.fallbacks : [] }
}

/**
 * Quem dá a nota, com a modalidade (OPE-268): o JEV salvo antes da modalidade existir (principal ou fallback
 * `jev/...`) vira modelo de decisão; o resto, sem marcação, continua texto.
 */
const scorerOf = (value: unknown) => {
    const model = modelOf(value)
    const saved = objectOf(value) ?? {}
    const provider = typeof saved.provider === "string" ? saved.provider : ""
    const fallbacks = model.fallbacks.map((item: unknown) => {
        const choice = objectOf(item)
        if (!choice || typeof choice.model !== "string" || choice.modality) return item
        return splitModelRef(choice.model)?.provider === "jev" ? { ...choice, modality: "decision" } : item
    })
    return { ...model, modality: modalityOf(provider, typeof saved.modality === "string" ? saved.modality : null), fallbacks }
}

/**
 * Configuração salva antes de um campo novo existir recebe o padrão dele antes de validar. Compatibilidade da OPE-248
 * (critério 7): a configuração única antiga (`writer`, `scorer`, `timeoutSeconds`, `defaults.threshold`) vale para as
 * DUAS execuções, ligadas e com o mesmo limiar — nada de execução sem modelo nem de configuração perdida.
 */
export function withSentinelDefaults(saved: unknown): unknown {
    const value = objectOf(saved)
    if (!value) return saved
    const legacy: SentinelExecutionSettings = {
        writer: modelOf(value.writer) as SentinelExecutionSettings["writer"],
        scorer: scorerOf(value.scorer) as SentinelExecutionSettings["scorer"],
        timeoutSeconds: typeof value.timeoutSeconds === "number" ? value.timeoutSeconds : SENTINEL_TIMEOUT_DEFAULT,
        instructions: "",
    }
    const execution = (key: SentinelExecution): unknown => {
        const own = objectOf(value[key])
        if (!own) return legacy
        return { ...DEFAULT_EXECUTION_SETTINGS, ...own, writer: modelOf(own.writer), scorer: scorerOf(own.scorer) }
    }
    const policy = objectOf(value.defaults) ?? {}
    const legacyThreshold = typeof policy.threshold === "number" ? policy.threshold : DEFAULT_THRESHOLD
    const executionPolicy = (key: SentinelExecution) => ({ enabled: true, threshold: legacyThreshold, ...(objectOf(policy[key]) ?? {}) })
    const alwaysOwner = objectOf(policy.alwaysOwner) ?? {}
    const { threshold: _threshold, ...policyRest } = policy
    void _threshold
    const { writer: _writer, scorer: _scorer, timeoutSeconds: _timeout, ...rest } = value
    void _writer
    void _scorer
    void _timeout
    return {
        ...DEFAULT_SENTINEL_SETTINGS,
        ...rest,
        triage: execution("triage"),
        review: execution("review"),
        defaults: { ...DEFAULT_SENTINEL_POLICY, ...policyRest, triage: executionPolicy("triage"), review: executionPolicy("review"), alwaysOwner: { ...DEFAULT_SENTINEL_POLICY.alwaysOwner, ...alwaysOwner } },
    }
}

/**
 * Campos da configuração única de antes da OPE-248, espelhando a TRIAGEM: gravados junto para que uma instância sem
 * esta versão (produção e prévia dividem o banco) continue lendo a configuração depois de um salvar na prévia.
 */
export function legacySentinelFields(settings: SentinelSettings): { writer: SentinelExecutionSettings["writer"]; scorer: SentinelExecutionSettings["scorer"]; timeoutSeconds: number; defaults: SentinelPolicy & { threshold: number } } {
    return { writer: settings.triage.writer, scorer: settings.triage.scorer, timeoutSeconds: settings.triage.timeoutSeconds, defaults: { ...settings.defaults, threshold: settings.defaults.triage.threshold } }
}

/**
 * Corrente de modelos de uma parte (D12): o principal seguido dos fallbacks, sem repetidos e sem os que não são
 * aceitos naquela parte. Vazia sem o modelo principal (a disponibilidade continua exigindo o principal).
 */
export function sentinelModelChain(settings: Pick<SentinelRunSettings, SentinelModelPart>, part: SentinelModelPart): SentinelModelRef[] {
    const config = settings[part]
    if (!config.provider || !config.model) return []
    // O redator é sempre texto; a nota segue a marcação (o JEV é sempre decisão).
    const modalityFor = (provider: string, modality: string | null | undefined): ModelModality => (part === "writer" ? "text" : modalityOf(provider, modality))
    const primaryModality = modalityFor(config.provider, "modality" in config ? config.modality : null)
    if (!primaryModalityAllowed(config.provider, primaryModality)) return []
    const chain: SentinelModelRef[] = [{ provider: config.provider as AiProviderId, model: config.model, variant: primaryModality === "decision" ? null : config.variant ?? null, modality: primaryModality }]
    for (const item of config.fallbacks ?? []) {
        const ref = splitModelRef(item.model)
        if (!ref) continue
        const modality = modalityFor(ref.provider, item.modality)
        if (part === "writer" && item.modality === "decision") continue
        if (!fallbackProviderAllowed(part, ref.provider, modality)) continue
        const entry: SentinelModelRef = { provider: ref.provider as AiProviderId, model: ref.model, variant: modality === "decision" ? null : item.variant ?? null, modality }
        if (chain.some((known) => known.provider === entry.provider && known.model === entry.model && known.variant === entry.variant && known.modality === entry.modality)) continue
        chain.push(entry)
    }
    return chain
}

/**
 * Rótulo de um modelo na corrente, no histórico e na Saída da IA. O de decisão leva "(decisão)": o mesmo id pode ser
 * texto e decisão (`openai/gpt-6-luna`), e sem a marca uma troca entre os dois apareceria como troca para o mesmo modelo.
 * O JEV, que só tem decisão, fica sem a marca (os rótulos já gravados continuam iguais).
 */
export const modelRefLabel = (ref: Pick<SentinelModelRef, "provider" | "model" | "variant"> & { modality?: ModelModality | null }) => {
    const marker = ref.modality === "decision" && ref.provider !== "jev" ? " (decisão)" : ref.variant ? ` (${ref.variant})` : ""
    return `${ref.provider}/${ref.model}${marker}`
}

/** `primaryChoice` da nota leva a modalidade (o mesmo id em texto e decisão são escolhas diferentes). */
export const scorerPrimaryChoice = (scorer: SentinelExecutionSettings["scorer"]) => ({ ...primaryChoice(scorer), modality: scorer.provider ? modalityOf(scorer.provider, scorer.modality) : "text" })

/**
 * Configuração da central salva antes do Sentinela (ou incompleta): herda o padrão global. Compatibilidade da OPE-248:
 * o limiar único antigo vale para as duas execuções; a central que personalizava continua personalizando as duas
 * com o mesmo limiar, e a que herdava continua herdando.
 */
export function withCentralSentinelDefaults(saved: unknown): CentralSentinel {
    const value = objectOf(saved)
    if (!value) return structuredClone(DEFAULT_CENTRAL_SENTINEL)
    const inherit = typeof value.inherit === "boolean" ? value.inherit : true
    const legacyThreshold = typeof value.threshold === "number" ? value.threshold : DEFAULT_THRESHOLD
    const execution = (key: SentinelExecution) => ({ inherit, enabled: true, threshold: legacyThreshold, ...(objectOf(value[key]) ?? {}) })
    const { threshold: _threshold, ...rest } = value
    void _threshold
    const parsed = centralSentinelSchema.safeParse({ ...DEFAULT_CENTRAL_SENTINEL, ...rest, triage: execution("triage"), review: execution("review") })
    return parsed.success ? parsed.data : structuredClone(DEFAULT_CENTRAL_SENTINEL)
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

/** "Usar como limiar da triagem" / "… da conferência" (OPE-248): grava só o limiar daquela execução. */
export const applyThresholdSchema = z.object({ threshold: z.number().int().min(0).max(100), execution: z.enum(SENTINEL_EXECUTIONS) })
export type ApplyThresholdInput = z.infer<typeof applyThresholdSchema>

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
