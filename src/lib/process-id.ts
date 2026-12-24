import { INSTANCE_ID, isPreviewInstance } from "./instance"

/**
 * Identificador do processo em `globalThis` (OPE-281). O `INSTANCE_ID` é calculado por módulo e o Next pode carregar o
 * módulo em mais de um bundle do mesmo processo: aqui todos leem o mesmo valor.
 */
const PROCESS_KEY = Symbol.for("opex.process-id")
const store = globalThis as unknown as Record<symbol, string | undefined>

export const processId = (): string => (store[PROCESS_KEY] ??= INSTANCE_ID)

/** Dono de um turno iniciado agora por este processo. */
export const currentRunOwner = (): { id: string; preview: boolean } => ({ id: processId(), preview: isPreviewInstance() })
