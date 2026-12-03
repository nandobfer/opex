import { AuditLog, type AcaoAuditoria as AcaoAuditoriaTipo } from "@/lib/db/models/AuditLog"
import { loggerFor } from "@/lib/logger"

export interface RecordAuditInput {
    userId: string
    entidade: string
    entidadeId: string
    acao: AcaoAuditoriaTipo
    antes?: Record<string, unknown>
    depois?: Record<string, unknown>
    ipAddress?: string
    userAgent?: string
    /**
     * Id do registro (ObjectId em hexadecimal), para entregas idempotentes: o mesmo evento gravado de novo cai na chave
     * duplicada (11000) em vez de criar outro registro. Sem ele, o Mongo gera um.
     */
    id?: string
    /** Quando a ação aconteceu, se a gravação for posterior (ex.: auditoria entregue de uma fila). Sem ele, agora. */
    timestamp?: Date
}

/**
 * Registra um evento de auditoria. Nunca lança: falha de auditoria é logada com Pino e não
 * derruba a operação já persistida.
 */
export async function recordAudit(input: RecordAuditInput): Promise<void> {
    try {
        await AuditLog.create({
            userId: input.userId,
            entidade: input.entidade,
            entidadeId: input.entidadeId,
            acao: input.acao,
            timestamp: new Date(),
            dadosAnteriores: input.antes,
            dadosNovos: input.depois,
            ipAddress: input.ipAddress,
            userAgent: input.userAgent,
        })
    } catch (error) {
        loggerFor({ userId: input.userId }).error(
            { err: error, entidade: input.entidade, entidadeId: input.entidadeId, acao: input.acao },
            "Falha ao gravar auditoria",
        )
    }
}

/**
 * Registra um evento de auditoria e **lança** se a gravação falhar. Para operações que só podem acontecer com o
 * registro persistido (ex.: revelar um segredo: o valor só sai depois de a auditoria estar gravada).
 */
export async function recordAuditStrict(input: RecordAuditInput): Promise<void> {
    await AuditLog.create({
        ...(input.id ? { _id: input.id } : {}),
        userId: input.userId,
        entidade: input.entidade,
        entidadeId: input.entidadeId,
        acao: input.acao,
        timestamp: input.timestamp ?? new Date(),
        dadosAnteriores: input.antes,
        dadosNovos: input.depois,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
    })
}

/** Ações de auditoria como objeto (compatível com o código copiado do Smart Desk). */
export const AcaoAuditoria = {
    LOGIN: "LOGIN",
    LOGOUT: "LOGOUT",
    CRIAR: "CRIAR",
    ATUALIZAR: "ATUALIZAR",
    EXCLUIR: "EXCLUIR",
    MOVER: "MOVER",
    ATRIBUIR: "ATRIBUIR",
    APROVAR: "APROVAR",
    DEVOLVER: "DEVOLVER",
    ABORTAR: "ABORTAR",
    IMPORTAR: "IMPORTAR",
    OPT_OUT: "OPT_OUT",
    EXECUTAR: "EXECUTAR",
    REVELAR_SEGREDO: "REVELAR_SEGREDO",
} as const satisfies Record<string, AcaoAuditoriaTipo>
