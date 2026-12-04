import { MURAL_TAB_LABEL_MAX } from "./limits"

/** Abas dos murais na página do agente (OPE-255, módulo PURO): `?aba=mural-<id>`. */

export const MURAL_TAB_PREFIX = "mural-"
const MURAL_TAB = /^mural-([a-f0-9]{24})$/

export const muralTabValue = (id: string) => `${MURAL_TAB_PREFIX}${id}`
export const isMuralTab = (value: string): boolean => MURAL_TAB.test(value)
export const muralIdOfTab = (value: string): string | null => MURAL_TAB.exec(value)?.[1] ?? null

/** Rótulo da aba (cortado) e o nome inteiro para a dica. */
export function muralTabLabel(name: string): { label: string; title?: string } {
    const trimmed = name.trim()
    if (trimmed.length <= MURAL_TAB_LABEL_MAX) return { label: trimmed }
    return { label: `${trimmed.slice(0, MURAL_TAB_LABEL_MAX - 1).trimEnd()}…`, title: trimmed }
}
