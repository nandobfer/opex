import { Schema, model, models, type Model, type Types } from "mongoose"
import { trackWrites } from "../write-watch"
import type { IRestartMark, IRunOwner } from "./Agentic"

/**
 * Refinamento de tarefa (Integrações › Agentes › Refinar tarefa):
 * - `task_refinements`: um refinamento por tarefa (sessão longa do OpenCode, estado, perguntas
 *   pendentes e a última especificação salva);
 * - a saída da IA é gravada na mesma coleção de eventos das sessões longas (`agentic_events`),
 *   chaveada pelo id do refinamento.
 */

export interface ITaskRefinement {
    _id: Types.ObjectId
    taskId: string
    taskCode: string
    taskTitle: string
    projectId: string
    centralId: string
    sessionId: string | null
    sessionDirectory: string | null
    /** Skill do OpenCode já ativada na sessão (evita reativar a cada turno da mesma sessão). */
    activeSkill: { sessionId: string; skillId: string } | null
    /** IDs de sessões do OpenCode já desvinculadas e ainda pendentes de exclusão. */
    pendingSessionDeletions: string[]
    /** Instante em que o último turno começou (delimita a reconexão automática e o attach). */
    turnStartedAt: Date | null
    /** Processo que acompanha o turno e a queda por reinício à espera da retomada (OPE-281). */
    runOwner?: IRunOwner | null
    restart?: IRestartMark | null
    /** "Parar" pedido pelo usuário (distingue a interrupção pedida das perdas); desliga a reconexão automática. */
    stopRequestedAt: Date | null
    /** Desfecho da última tentativa de reconexão (estado estável do ciclo automático do cliente). */
    reconnect: { outcome: string; message: string | null; at: Date } | null
    /** `idle`: parado esperando ação; `running`: turno do agente em andamento. */
    runState: string
    /** O agente julgou a especificação totalmente esclarecida. */
    resolved: boolean
    /** Turno de consolidação (o esclarecimento terminou e a IA está fechando a especificação). */
    finalizing: boolean
    error: string | null
    /** Texto acumulado do turno atual (de onde a especificação é extraída). */
    lastText: string
    /** Última especificação técnica gravada na tarefa. */
    spec: string | null
    lastPrompt: { text: string } | null
    /**
     * "Encerrar refinamento" na mesa (OPE-137): o agente parou e o refinamento conta como concluído
     * (a mesa vai para "Especificação pronta"), mesmo sem especificação. Um turno novo limpa.
     */
    closedAt: Date | null
    /**
     * "Refinar tarefa" sem vaga na central (OPE-137): o pedido (texto, anexos e modelos) fica aqui até a
     * mesa abrir pela fila; nenhum turno começa antes disso.
     */
    queuedStart: { text: string | null; fileIds: string[]; modelOverrides: Record<string, unknown> | null; queuedAt: Date } | null
    pendingForms: unknown[]
    pendingPermissions: unknown[]
    usage: { costUsd: number; inputTokens: number; outputTokens: number; reasoningTokens: number }
    heartbeatAt: Date | null
    /** Avisos liberados, como na mesa (OPE-286): em "Refinando" quem espera o dono é o refinamento. */
    pushReleases?: Record<string, string>
    startedAt: Date
    updatedAt: Date
    createdAt: Date
}

const TaskRefinementSchema = new Schema<ITaskRefinement>(
    {
        taskId: { type: String, required: true, unique: true },
        taskCode: { type: String, required: true },
        taskTitle: { type: String, required: true },
        projectId: { type: String, required: true },
        centralId: { type: String, required: true, index: true },
        sessionId: { type: String, default: null },
        sessionDirectory: { type: String, default: null },
        activeSkill: { type: Schema.Types.Mixed, default: null },
        pendingSessionDeletions: { type: [String], default: [] },
        turnStartedAt: { type: Date, default: null },
        runOwner: { type: Schema.Types.Mixed, default: null },
        restart: { type: Schema.Types.Mixed, default: null },
        stopRequestedAt: { type: Date, default: null },
        reconnect: { type: Schema.Types.Mixed, default: null },
        runState: { type: String, required: true, default: "idle" },
        resolved: { type: Boolean, default: false },
        finalizing: { type: Boolean, default: false },
        error: { type: String, default: null },
        lastText: { type: String, default: "" },
        spec: { type: String, default: null },
        lastPrompt: { type: Schema.Types.Mixed, default: null },
        closedAt: { type: Date, default: null },
        queuedStart: { type: Schema.Types.Mixed, default: null },
        pendingForms: { type: [Schema.Types.Mixed], default: [] },
        pendingPermissions: { type: [Schema.Types.Mixed], default: [] },
        usage: { type: Schema.Types.Mixed, default: () => ({ costUsd: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0 }) },
        heartbeatAt: { type: Date, default: null },
        pushReleases: { type: Schema.Types.Mixed },
        startedAt: { type: Date, default: () => new Date() },
    },
    { collection: "task_refinements", versionKey: false, timestamps: true, minimize: false },
)
// O aviso ao dono confere na memória se a espera mudou enquanto o envio era liberado (OPE-286).
trackWrites(TaskRefinementSchema)

if (process.env.NODE_ENV === "development") {
    delete models.TaskRefinement
}

export const TaskRefinement: Model<ITaskRefinement> = (models.TaskRefinement as Model<ITaskRefinement>) || model<ITaskRefinement>("TaskRefinement", TaskRefinementSchema)
