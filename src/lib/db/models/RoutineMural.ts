import { Schema, model, models, type Model, type Types } from "mongoose"
import { MURAL_ERROR_TTL_SECONDS, type MuralPart } from "@/features/routine-agents/murals/limits"

/**
 * Murais dos agentes rotineiros (OPE-255): `routine_murals` (dados + layout de cada mural) e `routine_mural_errors`
 * (erros de JS do layout relatados pela aba, com TTL). Ver `aicontext/modules/murals.md`. Os índices são garantidos
 * pela migração `ensure-routine-agent-indexes`.
 */

/** Quem fez uma alteração: um agente (na execução ou na conversa), o dono ou o próprio Opex (migração). */
export type MuralAuthor =
    | { kind: "agent"; agentId: Types.ObjectId; runId: string | null; sessionId: string | null }
    /** O dono: pela tela ou por meio do Agente Opex, do Maddox ou de um token de sistema (OPE-256). */
    | { kind: "owner"; via?: MuralOwnerVia | null; tokenName?: string | null }
    | { kind: "system"; reason: string }

export type MuralOwnerVia = "opex" | "maddox" | "token"

export interface IRoutineMural {
    name: string
    /** Nome sem maiúsculas nem acentos (único por agente). */
    nameKey: string
    description: string
    createdBy: MuralAuthor
    /** Agentes com acesso (todos escrevem; o dono atribui e retira, inclusive do criador — OPE-256). */
    agentIds: Types.ObjectId[]
    /** Posição legada (a do criador, OPE-255); a posição de cada agente fica em `tabOrder`. */
    order: number
    /** Posição da aba em cada agente (`{ [agentId]: posição }`, OPE-256). */
    tabOrder?: Record<string, number> | null
    /** Dados guardados como texto JSON (preserva a ordem e aceita chaves com `.` e `$`). */
    dataJson: string
    dataBytes: number
    layout: { html: string; css: string; js: string }
    /** Revisão em que o layout foi escrito (separa os erros por versão). */
    layoutRevision: number
    revision: number
    lastChange: { part: MuralPart; by: MuralAuthor; at: Date } | null
    /**
     * Renomeação feita pela migração (nome repetido) cuja auditoria e evento ainda não saíram: gravada na MESMA
     * atualização do nome, entregue fora do boot e apagada depois de entregue (retomada no boot seguinte se falhar).
     */
    pendingRename?: { from: string; to: string; revision: number; claimedAt: Date | null } | null
    createdAt: Date
    updatedAt: Date
}

const RoutineMuralSchema = new Schema<IRoutineMural>(
    {
        name: { type: String, required: true },
        nameKey: { type: String, required: true },
        description: { type: String, default: "" },
        createdBy: { type: Schema.Types.Mixed, required: true },
        agentIds: { type: [Schema.Types.ObjectId], default: [] },
        order: { type: Number, default: 0 },
        tabOrder: { type: Schema.Types.Mixed, default: undefined },
        dataJson: { type: String, default: "{}" },
        dataBytes: { type: Number, default: 2 },
        layout: { html: { type: String, default: "" }, css: { type: String, default: "" }, js: { type: String, default: "" } },
        layoutRevision: { type: Number, default: 0 },
        revision: { type: Number, default: 1 },
        lastChange: { type: Schema.Types.Mixed, default: null },
        pendingRename: { type: Schema.Types.Mixed, default: undefined },
    },
    { collection: "routine_murals", versionKey: false, timestamps: true },
)
RoutineMuralSchema.index({ agentIds: 1, order: 1 })
/**
 * Nome único por agente garantido no banco (criações e renomeações concorrentes, inclusive entre instâncias). A chave
 * começa por `nameKey` e tem nome próprio de propósito: não colide com o índice `agentIds_1_nameKey_1` da primeira
 * versão (não único), que fica como está — a migração nunca remove índice (`ensure-routine-mural-indexes`).
 */
export const MURAL_NAME_INDEX = "mural_name_unique"
RoutineMuralSchema.index({ nameKey: 1, agentIds: 1 }, { unique: true, name: MURAL_NAME_INDEX })

/**
 * Vagas e ordem dos murais de um agente (`routine_mural_slots`, um documento por agente): a reserva atômica de uma
 * vaga (`count` < limite) e da posição (`seq`) vale entre processos e instâncias (a prévia usa o mesmo banco).
 */
export interface IRoutineMuralSlot {
    _id: Types.ObjectId | string
    count: number
    seq: number
}

const RoutineMuralSlotSchema = new Schema<IRoutineMuralSlot>(
    { _id: { type: Schema.Types.ObjectId, required: true }, count: { type: Number, default: 0 }, seq: { type: Number, default: 0 } },
    { collection: "routine_mural_slots", versionKey: false },
)

export interface IRoutineMuralError {
    muralId: Types.ObjectId
    layoutRevision: number
    /** Assinatura do erro (tipo + mensagem + linha): o mesmo erro soma `count`. */
    signature: string
    kind: "error" | "unhandledrejection"
    message: string
    source: string | null
    line: number | null
    column: number | null
    stack: string | null
    count: number
    firstAt: Date
    lastAt: Date
}

const RoutineMuralErrorSchema = new Schema<IRoutineMuralError>(
    {
        muralId: { type: Schema.Types.ObjectId, required: true },
        layoutRevision: { type: Number, required: true },
        signature: { type: String, required: true },
        kind: { type: String, required: true },
        message: { type: String, required: true },
        source: { type: String, default: null },
        line: { type: Number, default: null },
        column: { type: Number, default: null },
        stack: { type: String, default: null },
        count: { type: Number, default: 1 },
        firstAt: { type: Date, required: true },
        lastAt: { type: Date, required: true },
    },
    { collection: "routine_mural_errors", versionKey: false },
)
RoutineMuralErrorSchema.index({ muralId: 1, layoutRevision: 1, signature: 1 }, { unique: true })
RoutineMuralErrorSchema.index({ muralId: 1, lastAt: -1 })
RoutineMuralErrorSchema.index({ lastAt: 1 }, { expireAfterSeconds: MURAL_ERROR_TTL_SECONDS })

/**
 * Histórico do layout (OPE-256, `routine_mural_layout_revisions`): uma linha por gravação do layout, as
 * `MURAL_LAYOUT_HISTORY` mais recentes de cada mural. `by: null` = layout anterior ao histórico (autor não registrado).
 */
export interface IRoutineMuralLayoutRevision {
    muralId: Types.ObjectId
    layoutRevision: number
    layout: { html: string; css: string; js: string }
    by: MuralAuthor | null
    at: Date
    /** Revisão do layout restaurada por esta gravação ("Voltar a esta versão"). */
    restoredFrom: number | null
}

const RoutineMuralLayoutRevisionSchema = new Schema<IRoutineMuralLayoutRevision>(
    {
        muralId: { type: Schema.Types.ObjectId, required: true },
        layoutRevision: { type: Number, required: true },
        layout: { html: { type: String, default: "" }, css: { type: String, default: "" }, js: { type: String, default: "" } },
        by: { type: Schema.Types.Mixed, default: null },
        at: { type: Date, required: true },
        restoredFrom: { type: Number, default: null },
    },
    { collection: "routine_mural_layout_revisions", versionKey: false },
)
RoutineMuralLayoutRevisionSchema.index({ muralId: 1, layoutRevision: -1 }, { unique: true })

export const RoutineMural: Model<IRoutineMural> = (models.RoutineMural as Model<IRoutineMural>) ?? model<IRoutineMural>("RoutineMural", RoutineMuralSchema)
export const RoutineMuralSlot: Model<IRoutineMuralSlot> = (models.RoutineMuralSlot as Model<IRoutineMuralSlot>) ?? model<IRoutineMuralSlot>("RoutineMuralSlot", RoutineMuralSlotSchema)
export const RoutineMuralError: Model<IRoutineMuralError> = (models.RoutineMuralError as Model<IRoutineMuralError>) ?? model<IRoutineMuralError>("RoutineMuralError", RoutineMuralErrorSchema)
export const RoutineMuralLayoutRevision: Model<IRoutineMuralLayoutRevision> =
    (models.RoutineMuralLayoutRevision as Model<IRoutineMuralLayoutRevision>) ?? model<IRoutineMuralLayoutRevision>("RoutineMuralLayoutRevision", RoutineMuralLayoutRevisionSchema)
