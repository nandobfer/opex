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
