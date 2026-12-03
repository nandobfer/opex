import { logger } from "@/lib/logger"
import { EnvironmentServer, EnvironmentsState, type IEnvironmentServer } from "@/features/environments/server/models"

/**
 * OPE-242: o builder do buildx passa a ser **por servidor**. Copia a configuração, a pendência e a última ação de
 * `environments_state` para o Servidor do Opex, uma vez: só quando o servidor ainda não tem `builder` e o estado antigo
 * tem. Não apaga nada de `environments_state` (a prévia divide o banco com a produção, que continua lendo ali).
 * Idempotente; falha de banco é relançada (a migração não fica marcada como feita).
 */
export async function copyBuilderToOpexServer(): Promise<"copied" | "skipped"> {
    const [server, state] = await Promise.all([
        EnvironmentServer.findOne({ kind: "opex" }).select({ builder: 1 }).lean<Pick<IEnvironmentServer, "_id" | "builder">>(),
        EnvironmentsState.findOne({ key: "default" }).select({ builder: 1, builderPending: 1, builderLastAction: 1 }).lean<{ builder?: Record<string, unknown> | null; builderPending?: unknown; builderLastAction?: unknown }>(),
    ])
    if (!server || server.builder || !state?.builder) return "skipped"
    const result = await EnvironmentServer.updateOne(
        { _id: server._id, $or: [{ builder: null }, { builder: { $exists: false } }] },
        { $set: { builder: state.builder, builderPending: state.builderPending ?? null, builderLastAction: state.builderLastAction ?? null } },
    )
    if (!result.modifiedCount) return "skipped"
    logger.info("[migration] Builder do servidor copiado para o Servidor do Opex (OPE-242)")
    return "copied"
}
