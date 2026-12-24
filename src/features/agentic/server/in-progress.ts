import { dbConnect } from "@/lib/db"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import type { InProgressWorkbenchDto } from "../types"
import { slotQueuePositions } from "./slots"
import { workbenchActivity, WORKBENCH_ACTIVITY_FIELDS } from "./workbench-activity"

/**
 * Mesas de trabalho em andamento (etapa diferente de concluída) para a lista "Trabalhos em
 * andamento": cada mesa executando (agente com período ativo) ou parada, com o motivo da espera
 * (revisão do plano, aprovação da prévia, PR, permissão/pergunta pendente, falha, interrupção ou vaga
 * na central — inclusive a reabertura de uma mesa concluída aguardando vaga).
 * Somente leitura — não escreve nem reconcilia (a limpeza de órfãos segue nas rotinas).
 */
export async function listWorkbenchesInProgress(): Promise<InProgressWorkbenchDto[]> {
    await dbConnect()
    const [docs, slots] = await Promise.all([
        AgenticWorkbench.find({ $or: [{ stage: { $ne: "done" } }, { pendingTurn: { $ne: null } }] })
            .select({ centralId: 1, taskId: 1, taskCode: 1, taskTitle: 1, updatedAt: 1, ...WORKBENCH_ACTIVITY_FIELDS })
            .sort({ updatedAt: -1 })
            .lean(),
        slotQueuePositions(),
    ])
    // Agente Sentinela (OPE-232): as decisões pendentes ficam no próprio documento (`sentinel.pendingDecisions`),
    // gravadas pela triagem e por cada resposta — a lista não consulta outra coleção.
    const items = docs.map((doc) => {
        const { stage, runState, running, waitingFor } = workbenchActivity(doc, slots.get(String(doc._id)) ?? null)
        return {
            workbenchId: String(doc._id),
            centralId: doc.centralId,
            taskId: doc.taskId,
            taskCode: doc.taskCode,
            taskTitle: doc.taskTitle,
            stage,
            runState,
            running,
            waitingFor,
        } satisfies InProgressWorkbenchDto
    })
    // Executando primeiro; entre os demais, o que mudou mais recentemente.
    return items.sort((a, b) => Number(b.running) - Number(a.running))
}
