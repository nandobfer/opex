import { LEGACY_PREVIEW_PORT_MAX, LEGACY_PREVIEW_PORT_MIN, MANUAL_STAGES, PREVIEW_PORT_MAX, PREVIEW_PORT_MIN, RUNNING_STAGES, WORKBENCH_MODEL_ROLES, WORKBENCH_STAGE_LABELS, type AgentRole, type ManualStage, type RunState, type WorkbenchModelRole, type WorkbenchStage } from "./constants"
import type { TaskAgenticFlow } from "@/features/tasks/constants"
import { REFINEMENT_IN_PROGRESS_REASON } from "@/features/refinement/constants"
import { normalizeColor } from "@/lib/colors"
import { defaultPreviewHost, isLoopbackHost } from "./preview-host"
import { modelChainOf } from "@nandobfer/integracoes/ia/agents"
import { withCentralSentinelDefaults } from "@/features/sentinel-agent/schemas"
import { centralConfigSchema, DEFAULT_AGENTIC_CI, defaultCentralConfig, type AgentConfig, type AgenticCi, type AgenticColumns, type AgenticPorts, type AgenticSettings, type CentralConfig } from "./schemas"

import type { ModelChoiceDto, ModelSourceDto, WorkbenchKind, WorkbenchModelsDto } from "./types"

/** Regras puras do desenvolvimento agêntico (cliente e servidor). */

/** Fluxo da mesa salvo (tarefa/mesa) → valor conhecido; qualquer registro antigo cai em `preview`. */
export const asAgenticFlow = (value: string | null | undefined): TaskAgenticFlow => (value === "auto_pr" ? "auto_pr" : "preview")

/**
 * Agente efetivo de uma etapa: o override da central vale campo a campo (agente vazio usa o
 * agente padrão; modelo vazio usa o modelo e a variante padrão).
 */
export function resolveAgent(settings: AgenticSettings, central: Pick<CentralConfig, "agents">, role: AgentRole): AgentConfig {
    const base = settings.agents[role]
    const override = central.agents[role]
    if (!override) return { ...base, fallbacks: base.fallbacks ?? [] }
    return {
        agent: override.agent || base.agent,
        model: override.model || base.model,
        variant: override.model ? override.variant : base.variant,
        // Fallback da central: ausente herda o padrão; `[]` = sem fallback; lista substitui o padrão.
        fallbacks: override.fallbacks ?? base.fallbacks ?? [],
    }
}

/**
 * Agente do Guia da entrega (OPE-282): sem modelo próprio (nem na central, nem no padrão), usa o modelo,
 * a variante e os fallbacks do Pull Request, sempre os atuais. O agente continua o do papel.
 */
export function resolveGuideAgent(settings: AgenticSettings, central: Pick<CentralConfig, "agents">): AgentConfig {
    const own = resolveAgent(settings, central, "guide")
    if (own.model) return own
    const pr = resolveAgent(settings, central, "pr")
    return { agent: own.agent, model: pr.model, variant: pr.variant, fallbacks: own.fallbacks?.length ? own.fallbacks : pr.fallbacks }
}

/**
 * Corrente de modelos de um turno: o principal (modelo do papel ou o trocado na mesa/fork; `null` =
 * modelo padrão do agente) seguido dos fallbacks, sem repetidos. O agente é o mesmo em todos.
 */
export function modelChain(agent: AgentConfig): AgentConfig[] {
    return modelChainOf<AgentConfig>(
        { agent: agent.agent, model: agent.model, variant: agent.variant },
        (agent.fallbacks ?? []).map((item) => ({ agent: agent.agent, model: item.model, variant: item.variant ?? null })),
    )
}

/** Modelo/variante trocados na mesa ou no fork (o agente continua o da etapa ou do Mode). */
export interface ModelOverride {
    model: string
    variant: string | null
}

/** Troca salva → válida (`null` quando ausente ou sem modelo). */
export function asModelOverride(value: unknown): ModelOverride | null {
    if (!value || typeof value !== "object") return null
    const { model, variant } = value as { model?: unknown; variant?: unknown }
    if (typeof model !== "string" || !model) return null
    return { model, variant: typeof variant === "string" && variant ? variant : null }
}

/**
 * Origem do modelo de um papel sem troca na mesa: `central` quando a central personaliza o modelo
 * do papel (mesma regra de `resolveAgent`: só o modelo próprio da central substitui o padrão) e
 * `global` quando ele vem das Configurações Padrão.
 */
export function modelSource(central: Pick<CentralConfig, "agents">, role: AgentRole): "central" | "global" {
    return central.agents[role]?.model ? "central" : "global"
}

/**
 * Escolha otimista depois de uma troca na mesa ou no fork: com modelo, vira a troca deste nível
 * (`level`); `model: null` volta ao valor herdado (`inherited`, com `inheritedSource`). Sem
 * `inherited` (DTO antigo), mantém o valor e só desliga o "trocado".
 */
export function optimisticModelChoice(current: ModelChoiceDto, input: { model: string | null; variant: string | null }, level: ModelSourceDto): ModelChoiceDto {
    if (input.model) return { ...current, model: input.model, variant: input.variant, overridden: true, source: level }
    const inherited = current.inherited ?? { model: current.model, variant: current.variant }
    return { ...current, ...inherited, overridden: false, source: current.inheritedSource ?? current.source }
}

/** Agente do turno com a troca de modelo aplicada: substitui modelo e variante e mantém o agente. */
export function applyModelOverride(agent: AgentConfig, override: ModelOverride | null | undefined): AgentConfig {
    return override?.model ? { ...agent, model: override.model, variant: override.variant } : agent
}

/** Modelo/variante para a tela (variante só com modelo definido). */
const choiceOf = (agent: AgentConfig) => ({ model: agent.model, variant: agent.model ? agent.variant : null })

/**
 * Modelo efetivo de um papel para a tela: o do papel ou o trocado, com o valor herdado (sem a troca)
 * e a origem. `source`/`overrideSource` seguem a precedência fork > mesa > central > global.
 */
export function toModelChoice(base: AgentConfig, override: ModelOverride | null, baseSource?: ModelSourceDto, overrideSource: ModelSourceDto = "workbench"): ModelChoiceDto {
    const effective = applyModelOverride(base, override)
    return {
        ...choiceOf(effective),
        overridden: Boolean(override),
        inherited: choiceOf(base),
        ...(baseSource ? { source: override ? overrideSource : baseSource, inheritedSource: baseSource } : {}),
    }
}

/**
 * Modelos da etapa inicial da mesa (antes de ela existir): central/global com as trocas escolhidas
 * na tela. Usa a mesma regra do servidor (`toModelChoice`) para o texto e o popover; `overrides` é o
 * rascunho local, que só é gravado quando a mesa abre (OPE-134).
 */
export function draftWorkbenchModels(
    settings: AgenticSettings,
    config: Pick<CentralConfig, "agents">,
    overrides: Partial<Record<WorkbenchModelRole, ModelOverride>>,
    refiner: RefinerAgent | null = null,
    adversary: AdversaryAgent | null = null,
): WorkbenchModelsDto {
    // O "Agente Adversário" só entra quando a revisão adversária se aplica à mesa (OPE-187).
    const roles = WORKBENCH_MODEL_ROLES.filter((role) => role !== "adversarial" || adversary)
    return Object.fromEntries(roles.map((role) => [role, toModelChoice(roleBaseAgent(settings, config, role, refiner, adversary), overrides[role] ?? null, roleModelSource(config, role))])) as WorkbenchModelsDto
}

/** Modelo do Agente Refinador (aba própria em Integrações › IA): base do papel "Refinamento" da mesa. */
export type RefinerAgent = Pick<AgentConfig, "agent" | "model" | "variant" | "fallbacks">

/** Agente do Agente Adversário (aba própria em Integrações › IA): base do papel "Agente Adversário" da mesa (OPE-187). */
export type AdversaryAgent = Pick<AgentConfig, "agent" | "model" | "variant" | "fallbacks">

/** Agente de outra aba (Refinador/Adversário) como base de um papel (`null` = modelo padrão do agente). */
const externalAgent = (source: RefinerAgent | AdversaryAgent | null): AgentConfig => ({
    agent: source?.agent ?? null,
    model: source?.model ?? null,
    variant: source?.model ? (source.variant ?? null) : null,
    fallbacks: source?.fallbacks ?? [],
})

/**
 * Agente base de um papel da mesa: os papéis do Agente Desenvolvedor seguem central/global; o
 * "Refinamento" (OPE-137) usa o Agente Refinador e o "Agente Adversário" (OPE-187) a aba dele
 * (`null` = ainda não carregado ou ilegível: modelo padrão do agente).
 */
export function roleBaseAgent(settings: AgenticSettings, config: Pick<CentralConfig, "agents">, role: WorkbenchModelRole, refiner: RefinerAgent | null, adversary: AdversaryAgent | null = null): AgentConfig {
    if (role === "refinement") return externalAgent(refiner)
    if (role === "adversarial") return externalAgent(adversary)
    return resolveAgent(settings, config, role)
}

/** Origem do modelo de um papel sem troca na mesa (Refinamento e Agente Adversário vêm sempre da aba do agente). */
export function roleModelSource(config: Pick<CentralConfig, "agents">, role: WorkbenchModelRole): ModelSourceDto {
    if (role === "refinement") return "refiner"
    if (role === "adversarial") return "adversary"
    return modelSource(config, role)
}

/**
 * Faixa de portas de uma central **salva**: sem `inheritPorts` (salva antes do padrão global) fica
 * personalizada com a própria faixa, e sem faixa salva (antes da faixa configurável) mantém a antiga
 * 4001–4098. Só a central salva como herdada (as novas nascem assim) segue o padrão global.
 */
function savedPorts(raw: unknown): Partial<CentralConfig["environment"]> {
    if (typeof raw !== "object" || raw === null) return {}
    const env = ((raw as Partial<CentralConfig>).environment ?? {}) as Partial<CentralConfig["environment"]>
    return {
        inheritPorts: env.inheritPorts === true,
        previewPortMin: typeof env.previewPortMin === "number" ? env.previewPortMin : LEGACY_PREVIEW_PORT_MIN,
        previewPortMax: typeof env.previewPortMax === "number" ? env.previewPortMax : LEGACY_PREVIEW_PORT_MAX,
    }
}

/** Configuração salva → validada; campos ausentes (versões antigas) caem nos padrões. */
export function parseCentralConfig(raw: unknown, sessionDirectory = "/"): CentralConfig {
    const value = typeof raw === "object" && raw !== null ? (raw as Partial<CentralConfig>) : {}
    const directory = typeof value.sessionDirectory === "string" && value.sessionDirectory.trim() ? value.sessionDirectory : sessionDirectory
    const base = defaultCentralConfig(directory)
    const merged = {
        ...base,
        ...value,
        worktreeRoot: value.worktreeRoot?.trim() ? value.worktreeRoot : base.worktreeRoot,
        // Nome antigo da paleta vira hex; cor inválida (ou ausente, nas centrais antigas) vira neutra sem descartar o resto da configuração.
        color: normalizeColor(value.color) ?? base.color,
        agents: { ...base.agents, ...value.agents },
        // Correção de CI: central sem valor próprio (anterior à OPE-81) herda o padrão global.
        git: { ...base.git, ...value.git, inheritCi: typeof value.git?.inheritCi === "boolean" ? value.git.inheritCi : value.git?.fixCi === undefined },
        environment: { ...base.environment, ...value.environment, ...savedPorts(raw), previewHost: savedPreviewHost(value.environment?.previewHost, base.environment.previewHost) },
        // Colunas: valores salvos são preservados como personalização (centrais antigas continuam como
        // estão); só o que foi explicitamente salvo herda o padrão global (`inheritQueue`/`inheritMovement`).
        columns: {
            inheritQueue: value.columns?.inheritQueue === true,
            inheritMovement: value.columns?.inheritMovement === true,
            queue: value.columns?.queue ?? null,
            onStart: value.columns?.onStart ?? null,
            onPr: value.columns?.onPr ?? null,
            onDone: value.columns?.onDone ?? null,
        },
        cleanup: { ...base.cleanup, ...value.cleanup },
        include: { ...base.include, ...value.include },
        forks: { ...base.forks, ...value.forks },
        // Agente Sentinela (OPE-232): central salva antes dele (ou incompleta) herda o padrão global.
        sentinel: withCentralSentinelDefaults(value.sentinel),
        instructions: { ...base.instructions, ...value.instructions },
    }
    const parsed = centralConfigSchema.safeParse(merged)
    if (parsed.success) return parsed.data
    // Só o endereço da prévia está vazio (nenhum host público conhecido): o resto da configuração é preservado e a mesa
    // avisa ao subir a prévia (a tela da central pede o endereço).
    const onlyPreviewHost = parsed.error.issues.every((issue) => issue.path.join(".") === "environment.previewHost")
    return onlyPreviewHost ? (merged as CentralConfig) : base
}

/** Endereço da prévia salvo: loopback (`localhost`…) de versões antigas vira o padrão (host público do Opex) ou vazio. */
function savedPreviewHost(saved: unknown, fallback: string): string {
    if (typeof saved !== "string") return fallback
    const host = saved.trim()
    return isLoopbackHost(host) ? (defaultPreviewHost() || "") : host
}

/** Chat durante a execução efetivo: a central liga/desliga só nela ou segue o padrão global. */
export function resolveLiveChat(settings: Pick<AgenticSettings, "liveChat">, central: Pick<CentralConfig, "liveChat">): boolean {
    if (central.liveChat === "on") return true
    if (central.liveChat === "off") return false
    return settings.liveChat === true
}

/** Diretório das sessões sugerido para um projeto (repositório): `<raiz>/<nome-do-repositório>`. */
export function defaultSessionDirectory(codeRoot: string, projectName: string): string {
    return `${codeRoot.replace(/\/+$/, "")}/${projectName.trim()}`
}

/**
 * Coluna de destino ao reabrir a mesa concluída: a mesma "Ao abrir a mesa" (desenvolvimento) e,
 * quando a central não a define, a coluna de entrada do vínculo — assim a tarefa sai da coluna de
 * conclusão e a issue é reaberta (`null` = não mover). Recebe as colunas **efetivas** (herdadas ou
 * personalizadas).
 */
export function reopenTargetColumn(columns: { onStart: string | null }, entryColumnKey: string | null): string | null {
    return columns.onStart ?? entryColumnKey ?? null
}

/** Colunas efetivas da central: o que ela não personaliza (`inherit*`) vem do padrão global da aba. */
export function resolveCentralColumns(global: AgenticColumns | undefined, columns: CentralConfig["columns"]): AgenticColumns {
    const fallback: AgenticColumns = {
        queue: global?.queue ?? null,
        onStart: global?.onStart ?? null,
        onPr: global?.onPr ?? null,
        onDone: global?.onDone ?? null,
    }
    return {
        queue: columns.inheritQueue ? fallback.queue : columns.queue,
        onStart: columns.inheritMovement ? fallback.onStart : columns.onStart,
        onPr: columns.inheritMovement ? fallback.onPr : columns.onPr,
        onDone: columns.inheritMovement ? fallback.onDone : columns.onDone,
    }
}

/** Faixa efetiva de portas das prévias: a padrão global (`inheritPorts`) ou a própria da central. */
export function resolveCentralPorts(global: AgenticPorts | undefined, env: Pick<CentralConfig["environment"], "inheritPorts" | "previewPortMin" | "previewPortMax">): { min: number; max: number } {
    if (env.inheritPorts) return { min: global?.previewPortMin ?? PREVIEW_PORT_MIN, max: global?.previewPortMax ?? PREVIEW_PORT_MAX }
    return { min: env.previewPortMin, max: env.previewPortMax }
}

const isValidPort = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1024 && value <= 65535

/**
 * Porta própria mantida ao voltar a herdar a faixa padrão: a atual quando válida; senão a salva e, por
 * fim, o padrão (campo oculto nunca deixa o formulário inválido).
 */
export function keepValidPort(current: unknown, saved: unknown, fallback: number): number {
    if (isValidPort(current)) return current
    return isValidPort(saved) ? saved : fallback
}

/** A central herda a faixa de portas do padrão global (precisa ler a configuração geral)? */
export const inheritsGlobalPorts = (env: Pick<CentralConfig["environment"], "inheritPorts">): boolean => env.inheritPorts === true

/** Correção de CI efetiva da central: herdada do padrão global da aba (`inheritCi`) ou personalizada. */
export function resolveCentralCi(global: AgenticCi | undefined, git: Pick<CentralConfig["git"], "inheritCi" | "fixCi" | "ciFixLimit">): AgenticCi {
    if (git.inheritCi) return { ...DEFAULT_AGENTIC_CI, ...global }
    return { fixCi: git.fixCi, ciFixLimit: git.ciFixLimit }
}

/**
 * Fluxo efetivo das mesas novas: a escolha explícita da tarefa sempre vence; sem ela, o fluxo do épico (OPE-274) e, por
 * fim, o padrão da central (`environment.publishPreview` ligado = `preview`, desligado = `auto_pr`).
 */
export function resolveCentralFlow(publishPreview: boolean, taskFlow: TaskAgenticFlow | null | undefined, epicFlow?: TaskAgenticFlow | null): TaskAgenticFlow {
    return taskFlow ?? epicFlow ?? (publishPreview ? "preview" : "auto_pr")
}

/** De onde veio o fluxo, para a tela (`null` = escolha da própria tarefa). */
export const centralFlowOrigin = (taskFlow: TaskAgenticFlow | null | undefined, epicFlow?: TaskAgenticFlow | null): string | null => (taskFlow ? null : epicFlow ? "padrão do épico" : "padrão da central")

/**
 * "Gerar plano após refinar" efetivo da mesa nova (OPE-137): a escolha da tarefa vence; sem ela, o padrão
 * da central (`environment.planAfterRefinement`, desligado por padrão).
 */
export function resolvePlanAfterRefinement(centralDefault: boolean | undefined, taskValue: boolean | null | undefined): boolean {
    return typeof taskValue === "boolean" ? taskValue : centralDefault === true
}

/** Menor porta livre da faixa (`null` = faixa esgotada). */
export function pickPreviewPort(used: Iterable<number>, min = PREVIEW_PORT_MIN, max = PREVIEW_PORT_MAX): number | null {
    const taken = new Set(used)
    for (let port = min; port <= max; port++) if (!taken.has(port)) return port
    return null
}

/**
 * Pré-requisitos do merge automático informados pelo GitHub. `mergeable_state` é o estado de
 * verificações/revisões (`clean`, `blocked`, `unstable`, `dirty`, `unknown`…).
 */
export interface PrMergeState {
    mergeable?: boolean | null
    mergeableState?: string | null
    draft?: boolean | null
}

/**
 * PR pronto para o merge automático: sem conflito (`mergeable: true`), fora do rascunho e sem
 * bloqueios pendentes (`blocked`/`unstable`) nem base desatualizada em relação às regras. Estados
 * `null` (GitHub calculando) e de bloqueio não autorizam o merge.
 */
export function prMergeReady(pr: PrMergeState): boolean {
    if (pr.draft) return false
    if (pr.mergeable !== true) return false
    return pr.mergeableState === "clean" || pr.mergeableState === "behind" || pr.mergeableState === "has_hooks"
}

/** `https://github.com/org/repo/pull/12` → `org/repo` (identidade do PR gravada na mesa). */
export function repoFromPrUrl(url: string): string | null {
    const match = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+/.exec(url)
    return match ? match[1]! : null
}

/** Estado de merge do PR lido no GitHub (só os campos usados para decidir conflito). */
export interface PullConflictState {
    mergeable?: boolean | null
    mergeable_state?: string | null
    base?: { sha: string } | null
    head?: { sha: string } | null
}

/**
 * Conflito de merge confirmado pelo GitHub (OPE-266): `mergeable: false` ou `mergeable_state: dirty`.
 * Bloqueios por verificações, revisões, regras de branch, base desatualizada (`behind`) ou rascunho não
 * são conflito; `mergeable: null` (GitHub calculando) também não.
 */
export function pullHasConflict(pull: Pick<PullConflictState, "mergeable" | "mergeable_state">): boolean {
    return pull.mergeable === false || pull.mergeable_state === "dirty"
}

/**
 * Ainda não tentamos resolver ESTE estado do PR? Compara os SHAs (base e head) salvos na última
 * resolução: um push (novo head) ou uma base nova libera outra tentativa; o mesmo estado não repete.
 */
export function conflictUntried(pr: { conflictBaseSha?: string | null; conflictHeadSha?: string | null }, pull: Pick<PullConflictState, "base" | "head">): boolean {
    const head = pull.head?.sha
    if (!head) return false
    return (pr.conflictBaseSha ?? null) !== (pull.base?.sha ?? null) || (pr.conflictHeadSha ?? null) !== head
}

export type WorkbenchAction =
    | "revise-plan"
    | "implement"
    | "request-correction"
    | "approve"
    | "submit-pr-feedback"
    | "reopen"
    | "reconnect"
    | "retry"
    | "interrupt"
    | "open-preview"
    /** "Gerar nova prévia" (Prévia pronta): reconstrói com o código atual pelo fluxo da mesa. */
    | "rebuild-preview"
    | "cancel-wait"
    /** Agente Adversário: corrigir os bloqueios, seguir mesmo assim ou revisar de novo. */
    | "adversarial-fix"
    | "adversarial-skip"
    | "adversarial-rerun"
    /**
     * Agente Sentinela (OPE-232): aplicar as decisões do plano (Plano pronto), seguir com os desvios aprovados e
     * enviar as decisões dos desvios ao planejador (Desvios para decidir), seguir sem o Sentinela (triagem ou
     * conferência interrompida) e refazer a triagem que falhou (Plano pronto, OPE-235).
     */
    | "sentinel-apply"
    | "sentinel-approve"
    | "sentinel-replan"
    | "sentinel-skip"
    | "sentinel-retriage"
    /** Refinamento na mesa (OPE-137), em "Especificação pronta". */
    | "generate-plan"
    | "continue-refinement"
    | "restart-refinement"

/** Etapas do refinamento na mesa: as ações de execução (Parar, Continuar…) são as do refinamento. */
export const REFINEMENT_STAGES: readonly WorkbenchStage[] = ["refining", "spec_ready"]
export const isRefinementStage = (stage: WorkbenchStage): boolean => REFINEMENT_STAGES.includes(stage)

/**
 * Ações disponíveis na mesa (os botões da tela e a guarda das rotas usam a mesma regra).
 * `hasSession` controla a oferta de **Reconectar** (só faz sentido com uma sessão do OpenCode já criada).
 * `waitingSlot`: a mesa aguarda vaga no limite da central — só é possível cancelar a espera.
 */
export function workbenchActions(stage: WorkbenchStage, runState: RunState, hasPreview: boolean, hasSession = true, waitingSlot = false, kind: WorkbenchKind = "repo"): WorkbenchAction[] {
    if (waitingSlot) return ["cancel-wait"]
    // Refinando: Parar/Continuar/Reconectar/Recomeçar/Encerrar são as ações do refinamento (rotas próprias).
    if (stage === "refining") return []
    if (stage === "spec_ready") return ["generate-plan", "continue-refinement", "restart-refinement"]
    if (runState === "running") return ["interrupt"]
    if (runState === "failed" || runState === "interrupted") {
        if (!RUNNING_STAGES.includes(stage)) return []
        // A revisão adversária roda numa sessão própria (já excluída): sem reconectar; refaz a rodada ou segue sem ela.
        if (stage === "adversarial_review") return ["retry", "adversarial-skip", "request-correction"]
        // Agente Sentinela: avaliação fora da sessão (sem reconectar); refaz ou segue sem ele — nunca trava a mesa.
        if (stage === "plan_triage" || stage === "sentinel_review") return ["retry", "sentinel-skip"]
        const reconnect: WorkbenchAction[] = hasSession ? ["reconnect"] : []
        // Falha depois do plano: reconectar (sem reenviar), tentar de novo ou voltar ao planejamento com uma correção.
        // Merge e exclusão da branch remota não têm "voltar ao planejamento": só reconectar e tentar de novo.
        if (stage === "planning" || stage === "finishing" || stage === "merging_pr" || stage === "deleting_pr_branch") return [...reconnect, "retry"]
        return [...reconnect, "retry", "request-correction"]
    }
    switch (stage) {
        case "plan_review":
            return ["implement", "revise-plan", "sentinel-apply", "sentinel-retriage"]
        case "sentinel_blocked":
            return ["sentinel-approve", "sentinel-replan"]
        case "adversarial_blocked":
            return ["adversarial-fix", "adversarial-rerun", "adversarial-skip"]
        case "preview":
            // Mesa Plugin (OPE-172): a prévia é a versão `preview` carregada ao vivo (sem container para reconstruir).
            if (kind === "plugin") return hasPreview ? ["open-preview", "request-correction", "approve"] : ["request-correction", "approve"]
            return hasPreview ? ["open-preview", "rebuild-preview", "request-correction", "approve"] : ["rebuild-preview", "request-correction", "approve"]
        case "changes_requested":
            return ["submit-pr-feedback"]
        case "done":
            return ["reopen"]
        default:
            return []
    }
}

export const canRun = (stage: WorkbenchStage, runState: RunState, action: WorkbenchAction, waitingSlot = false, kind: WorkbenchKind = "repo") => workbenchActions(stage, runState, true, true, waitingSlot, kind).includes(action)

/** Estado da mesa consultado pelas regras de "Definir etapa". */
export interface ManualStageState {
    stage: WorkbenchStage
    hasPlan: boolean
    hasPreview: boolean
    prOpen: boolean
    /**
     * A mesa tem branch de trabalho: "PR aberto" pode vincular um PR aberto dessa branch que a mesa ainda não
     * registrou (ex.: aberto pelo agente fora da etapa de abertura). O servidor confere no GitHub.
     */
    hasBranch?: boolean
    deleting: boolean
    /** Mesa Plugin (OPE-172): não tem Pull Request. */
    kind?: WorkbenchKind
}

/**
 * Motivo (pt-BR) pelo qual a mesa não pode ir para a etapa `target` pela ação "Definir etapa" —
 * `null` quando a transição é permitida. Mesma regra na tela, nas ferramentas do Opex e no servidor.
 */
export function manualStageBlock(target: ManualStage, state: ManualStageState): string | null {
    if (state.deleting) return "A mesa está sendo excluída: a limpeza do ambiente precisa terminar antes"
    if (state.stage === "done") return "A mesa já está concluída: use Reabrir mesa para continuar o trabalho"
    if (state.stage === target) return `A mesa já está em "${WORKBENCH_STAGE_LABELS[target]}"`
    if (state.stage === "refining") return "O refinamento está em andamento: encerre-o antes de definir a etapa"
    switch (target) {
        case "plan_review":
            return state.hasPlan ? null : "A mesa ainda não tem um plano para revisar"
        case "preview":
            return state.hasPreview ? null : "A mesa não tem uma prévia publicada"
        case "pr_open":
            if (state.kind === "plugin") return "Mesa de plugin não tem Pull Request"
            return state.prOpen || state.hasBranch ? null : "A mesa não tem um Pull Request aberto"
        case "changes_requested":
            if (state.kind === "plugin") return "Mesa de plugin não tem Pull Request"
            return state.prOpen ? null : "A mesa não tem um Pull Request aberto"
        case "done":
            return null
    }
}

export interface ManualStageOption {
    stage: ManualStage
    label: string
    available: boolean
    /** Motivo da recusa quando indisponível. */
    reason: string | null
}

/** Etapas que podem ser definidas na mesa, com a disponibilidade de cada uma (tela e `get_workbench` do Opex). */
export function manualStageOptions(workbench: { stage: WorkbenchStage; plans: unknown[]; previewUrl: string | null; pr: { state: string } | null; branch?: string | null; deletionRequestedAt: unknown; kind?: WorkbenchKind }): ManualStageOption[] {
    const state: ManualStageState = {
        kind: workbench.kind ?? "repo",
        stage: workbench.stage,
        hasPlan: workbench.plans.length > 0,
        hasPreview: Boolean(workbench.previewUrl),
        prOpen: workbench.pr?.state === "open",
        hasBranch: Boolean(workbench.branch),
        deleting: Boolean(workbench.deletionRequestedAt),
    }
    return MANUAL_STAGES.map((stage) => {
        const reason = manualStageBlock(stage, state)
        return { stage, label: WORKBENCH_STAGE_LABELS[stage], available: reason === null, reason }
    })
}

/** Tom do destaque de uma mesa em andamento: executando (verde), falhou (destructive) ou espera (warning). */
export type WorkbenchProgressTone = "running" | "waiting" | "failed"

export function workbenchProgressTone(input: { running: boolean; runState: RunState }): WorkbenchProgressTone {
    if (input.running) return "running"
    return input.runState === "failed" ? "failed" : "waiting"
}

/**
 * Motivo (pt-BR) pelo qual a mesa não está executando — o que ela aguarda do usuário (ou o que
 * precisa de ação, em falha/interrupção). `null` quando o agente está trabalhando (período ativo).
 * Falha/interrupção vêm antes das pendências: uma mesa reconciliada não deve exibir pedido obsoleto.
 */
export function workbenchWaitingReason(input: { stage: WorkbenchStage; runState: RunState; pendingPermissions: number; pendingForms: number; slotQueuePosition?: number | null; waitingSlot?: boolean; sentinelPending?: number }): string | null {
    const { stage, runState, pendingPermissions, pendingForms } = input
    if (input.waitingSlot) return `Aguardando vaga na central${input.slotQueuePosition ? ` (#${input.slotQueuePosition})` : ""}`
    if (runState === "running" && pendingPermissions === 0 && pendingForms === 0) return null
    if (stage === "refining" && (runState === "failed" || runState === "interrupted")) return "Refinamento interrompido — use Continuar ou Reconectar"
    if (runState === "failed") return "A etapa falhou — use Tentar novamente"
    if (runState === "interrupted") return "Execução interrompida — use Tentar novamente"
    if (pendingPermissions > 0) return "Aguardando você permitir uma ação"
    if (pendingForms > 0) return "Aguardando você responder uma pergunta"
    switch (stage) {
        case "refining":
            return "Refinamento parado — use Continuar"
        case "spec_ready":
            return "Especificação pronta: gere o plano ou continue o refinamento"
        case "plan_review":
            return input.sentinelPending ? `O Agente Sentinela pede ${input.sentinelPending} decisão(ões) no plano` : "Aguardando revisão do plano"
        case "sentinel_blocked":
            return "O Agente Sentinela encontrou desvios: decida como seguir"
        case "adversarial_blocked":
            return "O agente adversário bloqueou: decida como seguir"
        case "preview":
            return "Aguardando aprovação da prévia"
        case "pr_open":
            return "Aguardando comentário (@opex), revisão ou merge do PR"
        case "changes_requested":
            return "Aguardando descrever as mudanças"
        default:
            return "Aguardando você"
    }
}

/**
 * Motivo (pt-BR) pelo qual a mesa aguarda o **usuário** na lista da Central de desenvolvimento;
 * `null` quando o agente trabalha, aguarda a vez do build (`build_queued`), aguarda vaga na central ou a mesa concluiu
 * (`done`). É o recorte de `workbenchWaitingReason` para o item da lista de tarefas/mesas.
 */
export function workbenchUserWaitReason(input: { stage: WorkbenchStage; runState: RunState; pendingPermissions: number; pendingForms: number; waitingSlot?: boolean; sentinelPending?: number }): string | null {
    if (input.waitingSlot) return null
    if (input.stage === "done" || input.stage === "build_queued") return null
    return workbenchWaitingReason(input)
}

/** Estado da tela inicial da mesa para os bloqueios de "Abrir mesa e gerar o plano" e "Refinar tarefa" (OPE-137). */
export interface StartBlockInput {
    /** Central desativada ou desenvolvimento agêntico indisponível. */
    agentic: string | null
    /** A tarefa é de outro projeto. */
    otherProject: string | null
    /** Anexos das informações adicionais ainda enviando. */
    upload: string | null
    /** Agente Refinador (`undefined` enquanto carrega): disponibilidade e o refinamento existente. */
    refinement?: { available: boolean; reason: string | null; existing: { concluded: boolean; running: boolean; liveChat: boolean } | null }
    /** Há texto ou anexos nas informações adicionais. */
    hasInput: boolean
}

/** Motivo do bloqueio de "Abrir mesa e gerar o plano": refinamento não concluído bloqueia (item 8). */
export function openPlanBlockReason(input: StartBlockInput): string | null {
    const existing = input.refinement?.existing
    return input.agentic ?? input.otherProject ?? input.upload ?? (existing && !existing.concluded ? REFINEMENT_IN_PROGRESS_REASON : null)
}

/**
 * Motivo do bloqueio de "Refinar tarefa" (itens 3 e 6): mesmo bloqueio do "Abrir mesa", a disponibilidade do
 * Agente Refinador e, com o agente refinando e o chat durante a execução desligado, texto/anexos pendentes.
 */
export function startRefineBlockReason(input: StartBlockInput): string | null {
    if (input.agentic ?? input.otherProject) return input.agentic ?? input.otherProject
    if (!input.refinement) return "Verificando o Agente Refinador…"
    if (!input.refinement.available) return input.refinement.reason ?? "Refinar tarefa indisponível"
    if (input.upload) return input.upload
    const existing = input.refinement.existing
    if (existing && !existing.concluded && existing.running && input.hasInput && !existing.liveChat) return "O agente está refinando e o chat durante a execução está desligado: limpe as informações adicionais ou aguarde o agente parar"
    return null
}

/** Id do turno vivo da mesa no barramento: o do refinamento em "Refinando" (OPE-137), senão o da própria mesa. */
export function activeRunId(doc: { _id: unknown; stage: string; refinementId?: string | null }): string {
    return doc.stage === "refining" && doc.refinementId ? doc.refinementId : String(doc._id)
}
