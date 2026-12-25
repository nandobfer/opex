import { createHash } from "node:crypto"
import type { ProposalStatus } from "../constants"
import type { ProposalBrief, ProposalContent } from "../schemas"
import type { ProposalDraft, ProposalEditDto } from "../types"

/** Texto vigente, versão e situação das propostas (OPE-278). Módulo puro, só do servidor. */

export type ProposalText = Omit<ProposalContent, "brief"> & { brief: ProposalBrief | null }

export interface ProposalSource {
    runId: string
    appVersion: string
    /** Achados na numeração da análise de origem. */
    findings: string[]
}

type Written = Omit<ProposalDraft, "fingerprint">

export interface StoredProposal extends Written {
    runId: string
    latest: (Written & { runId: string; appVersion: string; at: Date }) | null
    edit?: ProposalEditDto | null
}

const pick = ({ title, type, impact, risk, effort, expectedResult, reassessment, brief }: Written): ProposalText => ({ title, type, impact, risk, effort, expectedResult, reassessment, brief: brief ?? null })

/** O texto do dono vale mais que o de qualquer análise; sem ele, vale o da análise mais recente. */
export const currentText = ({ edit, latest, ...original }: StoredProposal): ProposalText => edit?.content ?? pick(latest ?? original)

/** Análise a que os achados citados pertencem. */
export const sourceOf = ({ latest, runId, findings }: StoredProposal): ProposalSource => (latest ? { runId: latest.runId, appVersion: latest.appVersion, findings: latest.findings } : { runId, appVersion: "", findings })

/** Uma análise terminou depois da edição e trouxe outro texto, que não substituiu o do dono. */
export const editOutdated = ({ edit, latest }: Pick<StoredProposal, "edit" | "latest">): boolean => Boolean(edit && latest && new Date(latest.at).getTime() > new Date(edit.at).getTime())

/** Muda com o texto ou com a análise de origem. */
export function versionOf(proposal: StoredProposal): string {
    const { title, type, impact, risk, effort, expectedResult, reassessment, brief } = currentText(proposal)
    const { runId, findings } = sourceOf(proposal)
    const details = brief && [brief.experience, brief.rules, brief.acceptance, brief.tests, brief.dependencies]
    return createHash("sha256").update(JSON.stringify([title, type, impact, risk, effort, expectedResult, reassessment, details, runId, findings])).digest("hex").slice(0, 16)
}

export const isIncomplete = ({ brief }: Pick<ProposalText, "brief">): boolean => !brief || brief.experience.length === 0 || brief.acceptance.length === 0 || brief.tests.length === 0

export type ProposalAction = "edit" | "discard" | "reopen" | "approve"

const ALLOWED: Record<ProposalAction, readonly ProposalStatus[]> = { edit: ["open"], discard: ["open"], reopen: ["discarded"], approve: ["open"] }
const REFUSED: Record<ProposalStatus, string> = {
    open: "A proposta ainda aguarda decisão",
    converting: "A proposta já está virando tarefa",
    accepted: "A proposta já foi aprovada e tem uma tarefa",
    discarded: "A proposta foi descartada. Reabra-a para decidir de novo",
}

/** Por que a ação não vale na situação atual; `null` = vale. */
export const refusal = (action: ProposalAction, status: ProposalStatus): string | null => (ALLOWED[action].includes(status) ? null : REFUSED[status])

type Known = { fingerprint: string; signalKey?: string | null; status: ProposalStatus; createdTaskId?: string | null; runId: string; seenIn: readonly string[] }

/** A mesma sugestão, feita de novo depois de a tarefa dela ser entregue, é outra proposta. */
export const repeatedFingerprint = (fingerprint: string, runId: string) => `${fingerprint}|${runId}`

/**
 * A proposta que esta sugestão repete, com o mesmo título ou o mesmo sinal; `null` = é nova. A pendente, a descartada e a que virou
 * tarefa ainda não entregue só recebem a evidência nova. `proposals` vem da mais nova para a mais antiga.
 */
export function matchProposal<T extends Known>(draft: Pick<ProposalDraft, "fingerprint" | "signalKey">, proposals: readonly T[], { runId, delivered, used }: { runId: string; delivered: ReadonlySet<string>; used: ReadonlySet<string> }): T | null {
    const free = proposals.filter(({ fingerprint }) => !used.has(fingerprint))
    const titled = free.filter(({ fingerprint }) => fingerprint === draft.fingerprint || fingerprint.startsWith(`${draft.fingerprint}|`))
    const signaled = draft.signalKey ? free.filter(({ signalKey, fingerprint }) => signalKey === draft.signalKey && !titled.some((item) => item.fingerprint === fingerprint)) : []
    const candidates = [...titled, ...signaled]
    // Repetir a aplicação de uma análise encontra o que ela mesma gravou.
    const own = candidates.find((proposal) => proposal.runId === runId || proposal.seenIn.includes(runId))
    return own ?? candidates.find(({ status, createdTaskId }) => status !== "accepted" || !createdTaskId || !delivered.has(createdTaskId)) ?? null
}
