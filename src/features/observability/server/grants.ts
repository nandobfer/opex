import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { ObservabilityGrant, type IObservabilityGrant } from "@/lib/db/models/Observability"
import { observabilityGrantSchema, type ObservabilityGrantInput } from "../schemas"
import type { ObservabilityScope } from "./scope"

/**
 * Acesso temporário de uma sessão do OpenCode no host ao MCP da observabilidade. Quem abre a sessão emite a concessão com o
 * escopo e entrega o segredo a ela; o segredo não é recuperável depois.
 */

const PREFIX = "obs"
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex")

export interface IssuedGrant {
    id: string
    /** `Authorization: Bearer <token>`. Só existe nesta resposta: nunca vai para log, auditoria ou prompt. */
    token: string
    expiresAt: Date
}

export async function issueObservabilityGrant(input: ObservabilityGrantInput, now = new Date()): Promise<IssuedGrant> {
    const { projects, environments, from, to, ttlMinutes, issuedBy } = observabilityGrantSchema.parse(input)
    await dbConnect()
    const id = randomBytes(12).toString("hex")
    const secret = randomBytes(32).toString("base64url")
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000)
    await ObservabilityGrant.create({ _id: id, secretHash: hash(secret), projects, environments, from: new Date(from), to: new Date(to), issuedBy, createdAt: now, revokedAt: null, expiresAt })
    await recordAudit({ userId: issuedBy, entidade: "ObservabilityGrant", entidadeId: id, acao: AcaoAuditoria.CRIAR, depois: { projetos: projects, ambientes: environments, de: from, ate: to, validade: expiresAt.toISOString() } })
    return { id, token: `${PREFIX}_${id}.${secret}`, expiresAt }
}

export async function revokeObservabilityGrant(id: string, actorId: string, now = new Date()): Promise<boolean> {
    await dbConnect()
    const { modifiedCount } = await ObservabilityGrant.updateOne({ _id: id, revokedAt: null }, { $set: { revokedAt: now } })
    if (modifiedCount > 0) await recordAudit({ userId: actorId, entidade: "ObservabilityGrant", entidadeId: id, acao: AcaoAuditoria.EXCLUIR })
    return modifiedCount > 0
}

/** Escopo da concessão, ou `null` quando o segredo não confere, venceu ou foi revogado. Relida a cada chamada. */
export async function scopeOfAuthorization(authorization: string | null, now = Date.now()): Promise<Extract<ObservabilityScope, { kind: "grant" }> | null> {
    const match = /^Bearer obs_([a-f0-9]{24})\.([\w-]{20,100})$/.exec(authorization ?? "")
    if (!match) return null
    await dbConnect()
    const grant = await ObservabilityGrant.findById(match[1]).lean<IObservabilityGrant>()
    if (!grant) return null
    const matches = timingSafeEqual(Buffer.from(hash(match[2])), Buffer.from(grant.secretHash))
    // O TTL do MongoDB apaga com atraso: a validade é conferida aqui.
    if (!matches || grant.revokedAt || grant.expiresAt.getTime() <= now) return null
    return { kind: "grant", id: grant._id, projects: grant.projects, environments: grant.environments, from: grant.from.getTime(), to: grant.to.getTime() }
}
