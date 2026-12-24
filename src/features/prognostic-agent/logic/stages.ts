import { RUN_STAGES, type RunStage } from "../constants"

/** Etapas de uma análise: abrir uma encerra a anterior; o fim encerra a atual e pula as que não começaram. */

export interface StageState {
    id: RunStage
    startedAt: Date | null
    finishedAt: Date | null
    outcome: "ok" | "error" | "skipped" | null
}

export const firstStages = (now: Date): StageState[] => RUN_STAGES.map((id, index) => ({ id, startedAt: index === 0 ? now : null, finishedAt: null, outcome: null }))

export const enterStage = (stages: readonly StageState[], id: RunStage, now: Date): StageState[] =>
    stages.map((stage) => {
        if (stage.id === id) return { ...stage, startedAt: now }
        return stage.startedAt && !stage.finishedAt ? { ...stage, finishedAt: now, outcome: "ok" } : stage
    })

export const closeStages = (stages: readonly StageState[], outcome: "ok" | "error", now: Date): StageState[] =>
    stages.map((stage) => {
        if (!stage.startedAt) return { ...stage, outcome: "skipped" }
        return stage.finishedAt ? stage : { ...stage, finishedAt: now, outcome }
    })
