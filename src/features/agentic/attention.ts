/**
 * O que a mesa pede ao dono agora e a identidade desse pedido (OPE-286): regras puras, sem banco nem rede. A observação,
 * a reserva e o envio ficam em `server/attention.ts`.
 */

import { RUNNING_STAGES, type RunState, type WorkbenchStage } from "./constants"
import { workbenchUserWaitReason } from "./logic"
import { isAliveElsewhere, isStoppedByUser, type RunObserver } from "./restart-recovery"

type When = Date | string | null | undefined

interface AttentionRun {
    runState: RunState
    /** Turno vivo neste processo. */
    live: boolean
    pendingPermissions?: unknown[] | null
    pendingForms?: unknown[] | null
    turnStartedAt?: When
    heartbeatAt?: When
    runOwner?: { id: string; preview: boolean } | null
    restart?: { status: string } | null
    stopRequestedAt?: When
    reconnect?: { outcome?: string; at: Date | string } | null
}

export interface AttentionWorkbench extends AttentionRun {
    verification?:import('./verification').Verification|null
    stage: WorkbenchStage
    pendingTurn?: unknown
    deletionRequestedAt?: When
    sentinel?: { pendingDecisions?: number } | null
}

export interface AttentionRefinement extends AttentionRun {
    resolved?: boolean
    closedAt?: When
}

/** Um pedido em aberto (cada pergunta e cada permissão é um), com o próprio motivo em pt-BR. */
export interface AttentionRequest {
    key: string
    reason: string
}

const stamp = (value: When): number => (value ? new Date(value).getTime() : 0)

const requestKeys = (prefix: string, items: unknown[] | null | undefined): string[] =>
    (items ?? []).flatMap((item) => {
        const id = (item as { id?: unknown } | null)?.id
        return typeof id === "string" && id ? [`${prefix}:${id}`] : []
    })

/** Instante da última reconexão que voltou a acompanhar o turno: a queda seguinte é outro pedido. */
const reconnectedAt = (run: AttentionRun): number => (run.reconnect && (run.reconnect.outcome === "attached" || run.reconnect.outcome === "recovered") ? stamp(run.reconnect.at) : 0)

/**
 * Pedidos que a mesa faz ao dono, o mais importante primeiro, ou `null` quando não há o que avisar: agente trabalhando (inclusive em
 * outro processo), espera de vaga ou de build, mesa concluída ou em exclusão, retomada automática em curso, parada pedida
 * pelo próprio dono e etapa de execução que ainda vai começar. Em "Refinando" quem manda é o refinamento da tarefa.
 */
export function workbenchAttention(workbench: AttentionWorkbench, refinement: AttentionRefinement | null, self: RunObserver, now = Date.now()): AttentionRequest[] | null {
    const { stage } = workbench
    if (workbench.deletionRequestedAt || workbench.pendingTurn) return null
    const fromRefinement = (stage === "refining" || stage === "spec_ready") && refinement !== null
    if (fromRefinement && refinement.closedAt) return null
    // Refinamento resolvido com a mesa ainda em "Refinando": ela está a caminho de "Especificação pronta".
    if (stage === "refining" && refinement?.resolved && refinement.runState === "idle") return null

    const run: AttentionRun = stage === "refining" && refinement ? refinement : workbench
    let runState = run.runState
    if (runState === "running" && !run.live && !isAliveElsewhere(run, self, now)) runState = "interrupted"
    if (runState === "interrupted" && run.restart?.status === "pending") return null
    // Só a interrupção: "Definir etapa" para o turno anterior com a mesma marca e deixa a mesa numa espera nova.
    if (runState === "interrupted" && isStoppedByUser(run)) return null

    const permissions = requestKeys("permission", run.pendingPermissions)
    const forms = requestKeys("form", run.pendingForms)
    const halted = runState === "failed" || runState === "interrupted"
    const v=workbench.verification
    if(stage==='preview' && v && !halted && !permissions.length && !forms.length){
        if(v.waitingFix||['queued','running','rerunning','correcting'].includes(v.status)||v.kind==='infrastructure'&&!v.retries)return null
        if(v.status==='failed'||v.status==='stale')return [{key:`verification:${v.id}:${v.runAttempt}`,reason:v.message??'Confira as falhas das verificações.'}]
    }
    if (!halted && permissions.length + forms.length === 0 && stage !== "refining" && RUNNING_STAGES.includes(stage)) return null

    const requests = (keys: string[], pending: { pendingPermissions?: number; pendingForms?: number } = {}): AttentionRequest[] => {
        const reason = workbenchUserWaitReason({ stage, runState, pendingPermissions: 0, pendingForms: 0, sentinelPending: workbench.sentinel?.pendingDecisions ?? 0, ...pending })
        return reason ? keys.map((key) => ({ key, reason })) : []
    }
    const open = halted
        ? requests([`halt:${stage}:${stamp(run.turnStartedAt)}:${reconnectedAt(run)}`])
        : permissions.length + forms.length > 0
          ? [...requests(permissions, { pendingPermissions: permissions.length }), ...requests(forms, { pendingForms: forms.length })]
          : requests([`stage:${stage}:${stamp(fromRefinement ? refinement.turnStartedAt : workbench.turnStartedAt)}`])
    return open.length ? open : null
}
