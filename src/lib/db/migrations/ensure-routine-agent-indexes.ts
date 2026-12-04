import { RoutineAgent, RoutineAgentSecret, RoutineEntry, RoutineRun, RoutineRunStep } from "@/lib/db/models/RoutineAgent"
import { ensureRoutineMuralIndexes } from "./ensure-routine-mural-indexes"

/** Índices dos agentes rotineiros (OPE-130) e dos murais (OPE-255, com o TTL dos erros e as vagas). Idempotente em cada boot. */
export async function ensureRoutineAgentIndexes(): Promise<void> {
    await Promise.all([RoutineAgent.createIndexes(), RoutineRun.createIndexes(), RoutineRunStep.createIndexes(), RoutineEntry.createIndexes(), RoutineAgentSecret.createIndexes(), ensureRoutineMuralIndexes()])
}
