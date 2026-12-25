import type { EpicRefDto } from "./types"

/** Por que as propostas não podem virar tarefa agora. Editar e descartar continuam valendo. */
export const approvalBlock = (epic: Pick<EpicRefDto, "status">): string | null => (epic.status === "active" ? null : "Retome o desenvolvimento do épico para aprovar propostas")
