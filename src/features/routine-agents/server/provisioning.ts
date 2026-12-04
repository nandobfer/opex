import { ensureMemoryChannel, ensureAppToken } from "@/features/engramind/server/memory-network"
import { engramindTarget, type EngramindTarget } from "@/features/engramind/server/client"
import { AI_AGENTS, memoryChannelName, type ChannelNamespace } from "@/features/ai/agents"
import { RoutineAgent, type IRoutineProvisioning } from "@/lib/db/models/RoutineAgent"
import { ROUTINE_PROVISIONING_ORIGIN, routineChannelOf, routineGlobalChannel } from "../constants"
import { extraChannelsInstructions, extraChannelPrompt, parseExtraChannelPlan } from "../provision-plan"
import { IDENTITY_INSTRUCTIONS, identityNeeds, identityPrompt, parseGeneratedIdentity, routineAgentTitle } from "../identity-plan"
import { isPendingRoutineSlug, routineNameKey, uniqueRoutineSlug } from "../slug"
import { baseRoutineChannels, ensureRoutineEngramindAgent, ensureRoutineSubscriptions, ensureRoutineToken, listEngramindChannels } from "./engramind"
import { inFlight, whenChannelActionsDone } from "./provisioning-registry"
import { ensureHeartbeat } from "./heartbeat"
import { INSTANCE_ID } from "@/lib/instance"
import { loadRoutineAgentSettings } from "./settings"
import { AcaoAuditoria, auditAgent, loadAgentDoc, messageOf, publishAgentUpdated, routineLog, type RoutineAgentDoc } from "./shared"

/**
 * Subagente de provisionamento (OPE-130). Roda sozinho ao criar o agente (e em "Tentar de novo" /
 * "Reprovisionar"), sem pedir aprovação, e aplica tudo:
 * 0. `identity` (D8): gera o nome (só o papel) e/ou o objetivo que o dono deixou vazios, com uma nova
 *    tentativa quando a resposta é recusada, e fixa o slug definitivo do agente criado sem nome;
 * 1. cadastra o agente no Engramind (`<app>/rotineiro-<slug>` no app da instância, OPE-206, pelo token de app);
 * 2. emite o token do agente e o guarda **cifrado** no documento do agente;
 * 3. cria o canal próprio (e o global dos rotineiros) e assina `opex`, o global e o próprio;
 * 4. lê o objetivo e as instruções e decide os canais extras com o modelo configurado (D2): assina
 *    os existentes adequados e cria os novos;
 * 5. no motor OpenCode, cria a pasta de trabalho no host.
 *
 * Cada passo é idempotente e marca `steps.*`: "Tentar de novo" retoma o que faltou sem duplicar.
 * "Reprovisionar" refaz só os extras e **acrescenta** — nunca remove os canais base nem os extras já
 * assinados, e nunca assina nem cria um canal **bloqueado** pelo dono (OPE-143, `provisioning-channels.ts`). Falha → `provisioning.status = "error"` com a mensagem (o agente não executa).
 */

/** `identity`: só o passo 0 (o dono esvaziou o nome ou o objetivo de um agente já provisionado). */
export type ProvisionMode = "create" | "retry" | "reprovision" | "identity"


const NO_MODEL_MESSAGE = "Configure o modelo do provisionamento (Integrações › Agentes › Rotineiros)"

/** Dispara o provisionamento em segundo plano (deduplicado por agente). Nunca rejeita. */
export function startProvisioning(agentId: string, mode: ProvisionMode, actorId: string): Promise<void> {
    const current = inFlight.get(agentId)
    if (current) return current
    // Uma ação de canal em curso (OPE-143) termina antes: o provisionamento lê o agente já com o bloqueio gravado.
    // Batimento (OPE-147): outra instância no mesmo banco não dá este provisionamento por interrompido.
    const claim = RoutineAgent.updateOne({ _id: agentId }, { $set: { provisioningInstance: INSTANCE_ID, provisioningBeatAt: new Date() } }, { timestamps: false }).catch((error: unknown) =>
        routineLog.warn({ agentId, err: messageOf(error) }, "[routine-agents] batimento inicial do provisionamento não gravado"),
    )
    const run = Promise.all([claim, whenChannelActionsDone(agentId)])
        .then(() => provisionRoutineAgent(agentId, mode, actorId))
        .catch((error: unknown) => routineLog.warn({ agentId, err: messageOf(error) }, "[routine-agents] provisionamento falhou fora do fluxo"))
        .finally(() => inFlight.delete(agentId))
    inFlight.set(agentId, run)
    ensureHeartbeat()
    return run
}

async function save(agentId: string, provisioning: IRoutineProvisioning, extra: Record<string, unknown> = {}): Promise<void> {
    await RoutineAgent.updateOne({ _id: agentId }, { $set: { provisioning, ...extra } })
    await publishAgentUpdated(agentId)
}

/** Alvos do Engramind: admin (canais) e app (agente e assinaturas, quando há token de app). */
export async function routineEngramindTargets(actorId: string, warnings: string[] = []): Promise<{ admin: EngramindTarget; app: EngramindTarget; ns: ChannelNamespace }> {
    let admin: EngramindTarget
    let ns: ChannelNamespace
    try {
        admin = await engramindTarget()
        ns = await (await import("@/features/engramind/server/instance")).channelNamespace()
    } catch (error) {
        throw new Error(`Engramind indisponível: ${messageOf(error)}. Confira a integração Engramind e tente de novo.`)
    }
    return { admin, app: (await ensureAppToken(admin, actorId, warnings, ns.app)) ?? admin, ns }
}

/** Teto da chamada ao subagente: provedor que aceita a conexão e para de responder não prende o provisionamento. */
export const PLANNER_TIMEOUT_MS = 3 * 60_000
export const PLANNER_TIMEOUT_MESSAGE = `O modelo do provisionamento não respondeu em ${PLANNER_TIMEOUT_MS / 60_000} min. Confira o provedor em Integrações › Agentes › Rotineiros (ou troque o modelo) e use "Tentar de novo".`

/** Texto completo do subagente (uma chamada, resposta JSON), com teto de tempo que aborta a chamada. */
async function askPlanner(doc: RoutineAgentDoc, prompt: string, instructions: string): Promise<string> {
    const settings = await loadRoutineAgentSettings()
    if (!settings.provider || !settings.model) throw new Error(NO_MODEL_MESSAGE)
    const { streamAi } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/stream")
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            controller.abort()
            reject(new Error(PLANNER_TIMEOUT_MESSAGE))
        }, PLANNER_TIMEOUT_MS)
    })
    const read = async () => {
        let text = ""
        for await (const event of streamAi({
            provider: settings.provider!,
            model: settings.model!,
            variant: settings.variant,
            agent: settings.agent,
            instructions,
            prompt,
            title: `Provisionamento · ${routineAgentTitle(doc.name)}`,
            consumption: { origin: ROUTINE_PROVISIONING_ORIGIN, subject: String(doc._id) },
            signal: controller.signal,
        })) {
            if (event.type === "delta") text += event.text
            if (event.type === "error") throw new Error(event.message)
        }
        return text
    }
    // A corrida fecha o passo mesmo que o provedor ignore o sinal de abortar.
    return Promise.race([read(), timeout]).finally(() => clearTimeout(timer))
}

export const IDENTITY_FAILED_PREFIX = "Não foi possível gerar o nome do agente"

/** Nomes que o gerado não pode repetir: os agentes fixos e os outros rotineiros. */
async function takenNames(agentId: string): Promise<string[]> {
    const { AGENT_CATALOG } = await import("@/features/agent-metrics/catalog")
    const others = await RoutineAgent.find({ _id: { $ne: agentId } }).select({ name: 1 }).lean<{ name?: string }[]>()
    return [...AGENT_CATALOG.filter((agent) => agent.id !== "rotineiros").map((agent) => agent.navLabel), ...others.map((other) => other.name ?? "").filter(Boolean)]
}

/** Passo `identity`: gera só o que está vazio e fixa o slug do agente criado sem nome. Devolve o doc atualizado. */
async function ensureIdentity(doc: RoutineAgentDoc, actorId: string): Promise<RoutineAgentDoc> {
    const agentId = String(doc._id)
    const needs = identityNeeds({ name: doc.name ?? "", objective: doc.objective ?? "" })
    if (!needs.name && !needs.objective) return doc
    const taken = await takenNames(agentId)
    const context = { name: doc.name ?? "", objective: doc.objective ?? "", instructions: doc.instructions ?? "", takenNames: taken }
    let generated: { name?: string; objective?: string } | null = null
    let problem = ""
    // Validação restritiva com UMA nova tentativa (o modelo recebe o motivo da recusa).
    for (let attempt = 0; attempt < 2 && !generated; attempt++) {
        try {
            generated = parseGeneratedIdentity(await askPlanner(doc, identityPrompt(context, needs, problem || undefined), IDENTITY_INSTRUCTIONS), needs, taken)
        } catch (error) {
            problem = messageOf(error)
            if (problem.startsWith("Configure o modelo") || problem === PLANNER_TIMEOUT_MESSAGE) throw error
        }
    }
    if (!generated) throw new Error(`${IDENTITY_FAILED_PREFIX}: ${problem}. Informe o nome e o objetivo e tente de novo.`)
    const set: Record<string, unknown> = {}
    if (generated.name) {
        set.name = generated.name
        set.nameKey = routineNameKey(generated.name)
        set["generated.name"] = true
        if (isPendingRoutineSlug(doc.slug)) {
            const slugs = new Set((await RoutineAgent.find({ _id: { $ne: agentId } }).select({ slug: 1 }).lean<{ slug: string }[]>()).map((other) => other.slug))
            set.slug = uniqueRoutineSlug(generated.name, slugs)
        }
    }
    if (generated.objective) {
        set.objective = generated.objective
        set["generated.objective"] = true
    }
    // Só grava se o campo continua vazio (o dono pode ter preenchido enquanto o subagente gerava).
    const guard: Record<string, unknown> = { _id: agentId }
    if (generated.name) guard.name = ""
    if (generated.objective) guard.objective = ""
    const updated = await RoutineAgent.updateOne(guard, { $set: set })
    if (updated.modifiedCount) {
        await auditAgent(actorId, agentId, AcaoAuditoria.ATUALIZAR, { depois: { evento: "gerar identidade", nome: generated.name, objetivo: generated.objective, slug: set.slug } })
        routineLog.info({ agentId, name: generated.name ?? null, objective: Boolean(generated.objective) }, "[routine-agents] identidade gerada")
    }
    return loadAgentDoc(agentId)
}

export async function provisionRoutineAgent(agentId: string, mode: ProvisionMode, actorId: string): Promise<void> {
    let doc = await loadAgentDoc(agentId)
    const state: IRoutineProvisioning = {
        status: "running",
        error: null,
        at: new Date(),
        steps: { identity: false, ...(doc.provisioning?.steps ?? { agent: false, token: false, channels: false, extras: false, workdir: false }) },
        channels: doc.provisioning?.channels ?? [],
        extras: doc.provisioning?.extras ?? [],
        blocked: doc.provisioning?.blocked ?? [],
        warnings: [],
    }
    await save(agentId, state)
    const created: string[] = []
    try {
        doc = await ensureIdentity(doc, actorId)
        state.steps.identity = true
        await publishAgentUpdated(agentId)
        if (mode === "identity") {
            state.status = "ok"
            state.at = new Date()
            await save(agentId, state)
            return
        }
        const { admin, app, ns } = await routineEngramindTargets(actorId, state.warnings)

        await ensureRoutineEngramindAgent(ns.app, doc.slug, doc.name, doc.objective, app)
        state.steps.agent = true

        const { token, issued } = await ensureRoutineToken(ns.app, doc.slug, doc.engramindToken ?? null, app)
        state.steps.token = true
        // O token só vai para o banco (cifrado); a auditoria leva o prefixo.
        await RoutineAgent.updateOne({ _id: agentId }, { $set: { engramindToken: token } })

        await ensureMemoryChannel(routineGlobalChannel(ns), memoryChannelName("routine-global"), AI_AGENTS["routine-global"].description, admin)
        const own = routineChannelOf(doc.slug, ns)
        if ((await ensureMemoryChannel(own, memoryChannelName("routine-specific", doc.name), AI_AGENTS["routine-specific"].description, admin)) === "created") created.push(own)
        await ensureRoutineSubscriptions(ns.app, doc.slug, baseRoutineChannels(doc.slug, ns), app)
        state.steps.channels = true
        state.channels = baseRoutineChannels(doc.slug, ns)

        if (!state.steps.extras && doc.clonedFrom && mode !== "reprovision") {
            // Clone (OPE-252, D2): os extras do original, sem o subagente; os que sumiram do Engramind viram aviso.
            const known = new Set((await listEngramindChannels(admin)).map((channel) => channel.slug))
            const blocked = (state.blocked ?? []).map((item) => item.channel)
            const kept = state.extras.filter((item) => !blocked.includes(item.channel) && known.has(item.channel))
            for (const item of state.extras) if (!kept.includes(item)) state.warnings.push(blocked.includes(item.channel) ? `Canal extra do original está bloqueado neste agente: ${item.channel} — ignorado` : `Canal extra do original não existe mais: ${item.channel} — ignorado`)
            state.extras = kept
            await ensureRoutineSubscriptions(ns.app, doc.slug, kept.map((item) => item.channel), app)
            state.steps.extras = true
        }

        if (!state.steps.extras || mode === "reprovision") {
            const channels = await listEngramindChannels(admin)
            const known = new Set(channels.map((channel) => channel.slug))
            const blocked = (state.blocked ?? []).map((item) => item.channel)
            const answer = await askPlanner(doc, extraChannelPrompt(doc, channels, state.extras.map((item) => item.channel), blocked, ns), extraChannelsInstructions(ns))
            const plan = parseExtraChannelPlan(answer, channels, state.extras.map((item) => item.channel), blocked, ns)
            state.warnings.push(...plan.warnings)
            for (const item of plan.items) {
                // Slug que já existe (ou passou a existir) é assinatura, nunca recriação.
                const outcome = known.has(item.channel) ? "exists" : await ensureMemoryChannel(item.channel, item.name, item.description || item.reason, admin)
                if (outcome === "created") created.push(item.channel)
                state.extras.push({ channel: item.channel, name: item.name, reason: item.reason, created: outcome === "created" })
            }
            await ensureRoutineSubscriptions(
                ns.app,
                doc.slug,
                state.extras.map((item) => item.channel).filter((channel) => !blocked.includes(channel)),
                app,
            )
            state.steps.extras = true
        }

        if (doc.engine === "opencode") {
            const { ensureRoutineWorkdir } = await import("./workdir")
            const workdir = await ensureRoutineWorkdir(doc.slug)
            state.steps.workdir = true
            await RoutineAgent.updateOne({ _id: agentId }, { $set: { workdir } })
        } else state.steps.workdir = true

        state.status = "ok"
        state.at = new Date()
        await save(agentId, state)
        await auditAgent(actorId, agentId, AcaoAuditoria.EXECUTAR, {
            depois: { evento: mode === "reprovision" ? "reprovisionar" : "provisionar", canais: state.channels, extras: state.extras.map((item) => item.channel), bloqueados: (state.blocked ?? []).map((item) => item.channel), criados: created, tokenPrefix: issued ? token.prefix : undefined },
        })
        routineLog.info({ agentId, mode, extras: state.extras.length, created }, "[routine-agents] agente provisionado")
    } catch (error) {
        state.status = "error"
        state.error = messageOf(error)
        state.at = new Date()
        await save(agentId, state)
        await auditAgent(actorId, agentId, AcaoAuditoria.EXECUTAR, { depois: { evento: "provisionar", erro: state.error } })
        routineLog.warn({ agentId, mode, err: state.error }, "[routine-agents] provisionamento com erro")
    }
}
