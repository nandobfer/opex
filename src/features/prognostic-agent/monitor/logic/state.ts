import type { MonitorState, StoredState, WaitReason } from "../constants"

/** Estado mostrado: só Desativado e Pausado são gravados. */
export function monitorState({ stored, running, checked, wait }: { stored: StoredState; running: boolean; /** Já houve uma conferência ou análise. */ checked: boolean; wait: WaitReason | null }): MonitorState {
    if (stored === "disabled") return "disabled"
    if (running) return "analyzing"
    if (stored === "paused") return "paused"
    return !checked || wait === "evidence" ? "collecting" : "monitoring"
}
