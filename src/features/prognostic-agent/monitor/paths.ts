import { PROGNOSTIC_AGENT_PATH, prognosticRunPath, RUNS_TAB } from "../constants"
import type { NoticeDto } from "./types"

/** Endereços do acompanhamento. Módulo puro. */

export const CORRECTIONS_TAB = "correcoes"
/** Análises, acompanhamento e ciclos de um épico. */
export const epicCyclesPath = (epicId: string) => `${PROGNOSTIC_AGENT_PATH}?aba=${RUNS_TAB}&epico=${epicId}`
/** Onde o achado ou a comparação aparece na página da análise. */
export const findingAnchor = (key: string) => `achado-${key.replace(/[^A-Za-z0-9_-]/g, "-")}`

/** Para onde o aviso leva: o achado, a comparação da correção ou o acompanhamento do épico. */
export function noticePath(epicId: string, { key, kind, runId, findingId }: Pick<NoticeDto, "key" | "kind" | "runId" | "findingId">): string {
    if (!runId) return epicCyclesPath(epicId)
    // A comparação é identificada pela análise e pelo achado de origem, a segunda parte da chave.
    if (kind === "regression" || kind === "persistent") return `${prognosticRunPath(runId, CORRECTIONS_TAB)}#${findingAnchor(key.split("|")[1] ?? "")}`
    return findingId ? `${prognosticRunPath(runId, "achados")}#${findingAnchor(findingId)}` : prognosticRunPath(runId)
}
