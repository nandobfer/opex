import { RoutineAgent, RoutineAgentSecret, RoutineEntry, RoutineRun, RoutineRunStep } from "@/lib/db/models/RoutineAgent"
import { RoutineMural, RoutineMuralError } from "@/lib/db/models/RoutineMural"

/** Índices dos agentes rotineiros (OPE-130) e dos murais (OPE-255, com o TTL dos erros). Idempotente em cada boot. */
export async function ensureRoutineAgentIndexes(): Promise<void> {
    await Promise.all([
        RoutineAgent.createIndexes(),
        RoutineRun.createIndexes(),
        RoutineRunStep.createIndexes(),
        RoutineEntry.createIndexes(),
        RoutineAgentSecret.createIndexes(),
        RoutineMural.createIndexes(),
        RoutineMuralError.createIndexes(),
    ])
}
