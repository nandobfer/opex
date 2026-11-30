import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { fallbackAttachmentName, formatAttachmentSize, safeAttachmentName } from "@/lib/attachments"
import { chatFileKind, megabytesToBytes, type ChatFileDto, type ChatFileReservationDto, type ReserveChatFileInput } from "@/lib/chat-files/kind"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { loggerFor } from "@/lib/logger"
import { getFileObject, getFileUrl, getUploadUrl, headFile, storageErrorInfo } from "@/lib/storage/s3"
import { promoteStagedUpload, removeStoredObjectQuietly, StagedUploadError } from "@/lib/storage/staged-upload"
import { PROJECT_BOOTSTRAP_FILE_AUDIT_ENTITY } from "../constants"
import {
    BOOTSTRAP_FILE_CLEANUP_INTERVAL_MS,
    BOOTSTRAP_FILE_LINK_TTL_SECONDS,
    BOOTSTRAP_FILE_PENDING_TTL_MS,
    BOOTSTRAP_FILE_SIZE_MB,
    BOOTSTRAP_FILE_UPLOAD_URL_TTL_SECONDS,
    bootstrapDownloadDir,
    bootstrapFilePath,
    bootstrapHostFileName,
    type ReferenceFileEntry,
} from "../files"
import { ProjectBootstrap, ProjectBootstrapFile, type IProjectBootstrapFile, type ProjectBootstrapFileRef } from "./models"

/**
 * Arquivos de referência do bootstrap (OPE-231) — SOMENTE servidor. O binário vai direto do navegador ao
 * **Storage S3** (envio em duas fases de `@/lib/storage/staged-upload`); `project_bootstrap_files` guarda só
 * os metadados. O arquivo nasce sem dono e é vinculado ao bootstrap no envio da etapa 1; a cada turno do
 * agente, vira um link pré-assinado nas instruções duráveis (D3: o Opex não copia arquivos para o host).
 */

const FALLBACK_MIME = "application/octet-stream"
/** Vínculo sem bootstrap criado depois disso é tratado como envio interrompido (o create vem logo após o vínculo). */
export const BOOTSTRAP_FILE_CLAIM_LEASE_MS = 10 * 60 * 1000
const log = () => loggerFor({ module: "project-bootstrap", feature: "files" })
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const notFound = () => new DomainError(404, "Arquivo não encontrado", "BOOTSTRAP_FILE_NOT_FOUND")
const maxBytes = megabytesToBytes(BOOTSTRAP_FILE_SIZE_MB)
const tooLarge = (name: string, size: number) => new DomainError(413, `"${name}" tem ${formatAttachmentSize(size)}: o limite é ${formatAttachmentSize(maxBytes)} por arquivo`, "BOOTSTRAP_FILE_TOO_LARGE")

const refOf = (doc: Pick<IProjectBootstrapFile, "_id" | "name" | "mediaType" | "size">): ProjectBootstrapFileRef => ({ id: doc._id.toString(), name: doc.name, mediaType: doc.mediaType, size: doc.size })

export const toBootstrapFileDto = (file: ProjectBootstrapFileRef): ChatFileDto => ({ ...file, kind: chatFileKind(file.mediaType, file.name), url: bootstrapFilePath(file.id) })

async function findFile(id: string): Promise<IProjectBootstrapFile> {
    if (!Types.ObjectId.isValid(id)) throw notFound()
    await dbConnect()
    const doc = await ProjectBootstrapFile.findById(id).lean<IProjectBootstrapFile>()
    if (!doc) throw notFound()
    return doc
}

// ── Envio em duas fases ────────────────────────────────────────────────────

/** Reserva o envio (sem teto de quantidade nem restrição de tipo: D1 e D2). Fica sem dono até o envio da etapa 1. */
export async function reserveBootstrapFile(input: ReserveChatFileInput): Promise<ChatFileReservationDto> {
    await dbConnect()
    void cleanupPendingBootstrapFilesThrottled()
    const mediaType = (input.mediaType?.trim() || FALLBACK_MIME).toLowerCase()
    const safeName = safeAttachmentName(input.name.trim() || fallbackAttachmentName(mediaType))
    const name = safeName === "." || safeName === ".." ? "arquivo" : safeName
    if (input.size > maxBytes) throw tooLarge(name, input.size)
    const _id = new Types.ObjectId()
    const id = _id.toString()
    const uploadKey = `project-bootstrap/tmp/${id}/${name}`
    await ProjectBootstrapFile.create({ _id, bootstrapId: null, claimedAt: null, name, mediaType, size: input.size, key: `project-bootstrap/files/${id}/${name}`, uploadKey, ready: false })
    let url: string
    try {
        url = await getUploadUrl(uploadKey, mediaType, BOOTSTRAP_FILE_UPLOAD_URL_TTL_SECONDS, "browser")
    } catch (error) {
        await ProjectBootstrapFile.deleteOne({ _id })
        log().warn({ err: errorText(error) }, "[project-bootstrap] storage indisponível ao reservar o envio")
        throw new DomainError(503, "O Storage S3 não está configurado ou não respondeu. Configure em Integrações › Storage S3.", "BOOTSTRAP_FILE_STORAGE_UNAVAILABLE")
    }
    return { id, method: "PUT", url, headers: { "Content-Type": mediaType }, expiresIn: BOOTSTRAP_FILE_UPLOAD_URL_TTL_SECONDS }
}

/** Confirma o envio (confere e promove o objeto no storage) e audita nome, tamanho e tipo. Idempotente. */
export async function completeBootstrapFile(id: string, actorId: string): Promise<ChatFileDto> {
    const doc = await findFile(id)
    if (doc.deleting) throw notFound()
    if (doc.ready) return toBootstrapFileDto(refOf(doc))
    let promoted: { size: number; contentType: string | undefined }
    try {
        promoted = await promoteStagedUpload({ uploadKey: doc.uploadKey!, key: doc.key, maxBytes })
    } catch (error) {
        if (!(error instanceof StagedUploadError)) throw error
        // O objeto definitivo já pode existir se outra confirmação promoveu o PUT e ainda não gravou o Mongo.
        if (error.failure === "not_uploaded") {
            const final = await headFile(doc.key).catch((failure: unknown) => {
                if (storageErrorInfo(failure).kind !== "not_found") throw new DomainError(502, "Não foi possível confirmar o arquivo no storage. Tente novamente em instantes.", "BOOTSTRAP_FILE_STORAGE_UNAVAILABLE")
                return null
            })
            if (final?.contentLength && final.contentLength <= maxBytes) return confirmBootstrapFile(doc, { size: final.contentLength, contentType: final.contentType }, actorId)
        }
        switch (error.failure) {
            case "not_uploaded":
                throw new DomainError(400, `"${doc.name}" não chegou ao storage. Envie de novo.`, "BOOTSTRAP_FILE_NOT_UPLOADED")
            case "empty":
                throw new DomainError(400, `"${doc.name}" está vazio e não foi aceito.`, "BOOTSTRAP_FILE_EMPTY")
            case "too_large":
                throw tooLarge(doc.name, error.size ?? 0)
            default:
                throw new DomainError(502, "Não foi possível confirmar o arquivo no storage. Tente novamente em instantes.", "BOOTSTRAP_FILE_STORAGE_UNAVAILABLE")
        }
    }
    return confirmBootstrapFile(doc, promoted, actorId)
}

async function confirmBootstrapFile(doc: IProjectBootstrapFile, promoted: { size: number; contentType: string | undefined }, actorId: string): Promise<ChatFileDto> {
    const mediaType = (doc.mediaType === FALLBACK_MIME && promoted.contentType ? promoted.contentType : doc.mediaType).toLowerCase()
    const id = String(doc._id)
    const result = await ProjectBootstrapFile.updateOne({ _id: doc._id, ready: false, deleting: { $ne: true } }, { $set: { ready: true, size: promoted.size, mediaType, uploadKey: null } })
    if (!result.matchedCount) {
        const current = await ProjectBootstrapFile.findById(doc._id).lean<IProjectBootstrapFile>()
        if (current?.ready && !current.deleting) return toBootstrapFileDto(refOf(current))
        await removeStoredObjectQuietly(doc.key)
        throw notFound()
    }
    await recordAudit({ userId: actorId, entidade: PROJECT_BOOTSTRAP_FILE_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.CRIAR, depois: { nome: doc.name, tamanho: promoted.size, tipo: mediaType } })
    return toBootstrapFileDto(refOf({ ...doc, size: promoted.size, mediaType }))
}

/** Remove um arquivo ainda não enviado com a etapa 1 (409 depois de vinculado a um bootstrap). */
export async function deletePendingBootstrapFile(id: string, actorId: string): Promise<void> {
    const file = await findFile(id)
    const doc = await ProjectBootstrapFile.findOneAndUpdate({ _id: file._id, bootstrapId: null, deleting: { $ne: true } }, { $set: { deleting: true } }).lean<IProjectBootstrapFile>()
    if (!doc) {
        if ((await findFile(id)).bootstrapId) throw new DomainError(409, "O arquivo já foi enviado com o bootstrap e não pode ser removido", "BOOTSTRAP_FILE_SENT")
        return
    }
    // Um PUT iniciado antes da remoção ainda pode chegar ao bucket. Mantenha a reserva cancelada
    // para a limpeza oportunista conferir de novo depois que a URL de upload já não for válida.
    await purgeBootstrapFile(doc, !doc.ready)
    // Só a remoção de um arquivo confirmado é registrada (cancelar um envio pela metade não tem o que auditar).
    if (doc.ready) await recordAudit({ userId: actorId, entidade: PROJECT_BOOTSTRAP_FILE_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.EXCLUIR, antes: { nome: doc.name, tamanho: doc.size } })
}

/** Conteúdo de referência sempre por download. Aceita `Range`. */
export async function bootstrapFileContent(id: string, range?: string): Promise<Response> {
    const doc = await findFile(id)
    if (!doc.ready || doc.deleting) throw notFound()
    const headers: Record<string, string> = {
        "Content-Type": FALLBACK_MIME,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=3600",
    }
    let file: Awaited<ReturnType<typeof getFileObject>>
    try {
        file = await getFileObject(doc.key, range ? { range } : {})
    } catch (error) {
        if (storageErrorInfo(error).kind === "not_found") throw notFound()
        throw new DomainError(502, "Não foi possível carregar o arquivo. Tente novamente em instantes.", "BOOTSTRAP_FILE_STORAGE_UNAVAILABLE")
    }
    headers["Accept-Ranges"] = file.acceptRanges ?? "bytes"
    if (file.contentLength != null) headers["Content-Length"] = String(file.contentLength)
    if (file.contentRange) headers["Content-Range"] = file.contentRange
    return new Response(file.body, { status: file.contentRange ? 206 : 200, headers })
}

// ── Vínculo ao bootstrap ───────────────────────────────────────────────────

/** Confere os arquivos do envio da etapa 1: confirmados e sem dono. Não vincula. */
export async function loadClaimableBootstrapFiles(fileIds: readonly string[] | undefined): Promise<ProjectBootstrapFileRef[]> {
    const ids = [...new Set(fileIds?.map((id) => id.toLowerCase()) ?? [])]
    if (!ids.length) return []
    const notClaimable = () => new DomainError(400, "Algum arquivo de referência não foi encontrado (expirou, ainda está em envio ou já foi usado): envie de novo", "BOOTSTRAP_FILE_NOT_FOUND")
    if (ids.some((id) => !Types.ObjectId.isValid(id))) throw notClaimable()
    await dbConnect()
    const query = () => ProjectBootstrapFile.find({ _id: { $in: ids }, ready: true, bootstrapId: null, deleting: { $ne: true } }).lean<IProjectBootstrapFile[]>()
    let docs = await query()
    // Um envio interrompido pode ter deixado os arquivos presos a um bootstrap que nunca nasceu: libera e confere de novo.
    if (docs.length !== ids.length && (await reconcileOrphanBootstrapFiles())) docs = await query()
    if (docs.length !== ids.length) throw notClaimable()
    const byId = new Map(docs.map((doc) => [doc._id.toString(), refOf(doc)]))
    return ids.map((id) => byId.get(id)!)
}

/** Vincula os arquivos ao bootstrap. Se outro envio levou algum no meio do caminho, desfaz e recusa (409). */
export async function claimBootstrapFiles(files: readonly ProjectBootstrapFileRef[], bootstrapId: string): Promise<void> {
    if (!files.length) return
    const ids = files.map((file) => new Types.ObjectId(file.id))
    const result = await ProjectBootstrapFile.updateMany({ _id: { $in: ids }, ready: true, bootstrapId: null, deleting: { $ne: true } }, { $set: { bootstrapId, claimedAt: new Date(), committed: false } })
    if (result.modifiedCount === files.length) return
    await releaseBootstrapFiles(bootstrapId)
    throw fileConflict()
}

const fileConflict = () => new DomainError(409, "Algum arquivo de referência acabou de ser usado ou removido: envie os arquivos de novo", "BOOTSTRAP_FILE_CONFLICT")

/**
 * Confirma o vínculo depois de o bootstrap existir (`committed`): a partir daqui a reconciliação não o desfaz.
 * Se a reconciliação liberou algum arquivo entre o vínculo e a criação (pedido suspenso além do lease),
 * retoma o arquivo de forma atômica; se outro envio já o levou, recusa (409) e quem chamou desfaz o bootstrap.
 */
export async function commitBootstrapFiles(files: readonly ProjectBootstrapFileRef[], bootstrapId: string): Promise<void> {
    if (!files.length) return
    const ids = files.map((file) => new Types.ObjectId(file.id))
    await ProjectBootstrapFile.updateMany({ _id: { $in: ids }, bootstrapId }, { $set: { committed: true } })
    const committed = () => ProjectBootstrapFile.countDocuments({ _id: { $in: ids }, bootstrapId, committed: true })
    if ((await committed()) === files.length) return
    await ProjectBootstrapFile.updateMany({ _id: { $in: ids }, ready: true, bootstrapId: null, deleting: { $ne: true } }, { $set: { bootstrapId, claimedAt: new Date(), committed: true } })
    if ((await committed()) === files.length) return
    throw fileConflict()
}

/** Devolve os arquivos de um bootstrap que não chegou a ser criado para "sem dono". */
export async function releaseBootstrapFiles(bootstrapId: string): Promise<void> {
    await ProjectBootstrapFile.updateMany({ bootstrapId }, { $set: { bootstrapId: null, claimedAt: null, committed: false } })
}

// ── Entrega ao agente ──────────────────────────────────────────────────────

/**
 * Arquivos de referência para as instruções do turno: caminho no host (fora do repositório) e um link
 * pré-assinado novo (24 h). Falha fechada: sem link para algum arquivo, lança (o agente precisa de todos).
 */
export async function referenceFilesForAgent(bootstrapId: string, files: readonly ProjectBootstrapFileRef[] | undefined): Promise<{ entries: ReferenceFileEntry[]; downloadDir: string }> {
    const downloadDir = bootstrapDownloadDir(bootstrapId)
    if (!files?.length) return { entries: [], downloadDir }
    await dbConnect()
    const docs = await ProjectBootstrapFile.find({ _id: { $in: files.map((file) => new Types.ObjectId(file.id)) }, bootstrapId, ready: true }).lean<IProjectBootstrapFile[]>()
    const byId = new Map(docs.map((doc) => [doc._id.toString(), doc]))
    const entries: ReferenceFileEntry[] = []
    for (const [index, file] of files.entries()) {
        const doc = byId.get(file.id)
        if (!doc) throw new DomainError(502, `O arquivo de referência "${file.name}" não foi encontrado no Opex`, "BOOTSTRAP_FILE_LINK_FAILED")
        let url: string
        try {
            url = await getFileUrl(doc.key, { downloadName: doc.name, expiresIn: BOOTSTRAP_FILE_LINK_TTL_SECONDS })
        } catch {
            log().warn({ fileId: file.id }, "[project-bootstrap] link do arquivo de referência não gerado")
            throw new DomainError(502, `Não foi possível gerar o link do arquivo de referência "${doc.name}" no Storage S3`, "BOOTSTRAP_FILE_LINK_FAILED")
        }
        entries.push({ name: doc.name, mediaType: doc.mediaType, size: doc.size, kind: chatFileKind(doc.mediaType, doc.name), path: `${downloadDir}/${bootstrapHostFileName(index, doc.name)}`, url })
    }
    return { entries, downloadDir }
}

// ── Limpeza ────────────────────────────────────────────────────────────────

async function purgeBootstrapFile(doc: Pick<IProjectBootstrapFile, "_id" | "key" | "uploadKey">, keepReservation = false): Promise<boolean> {
    const temporary = await removeStoredObjectQuietly(doc.uploadKey)
    const final = await removeStoredObjectQuietly(doc.key)
    if (!temporary || !final) return false
    if (!keepReservation) await ProjectBootstrapFile.deleteOne({ _id: doc._id, bootstrapId: null, deleting: true })
    return true
}

/**
 * Devolve para "sem dono" os arquivos cujo vínculo venceu o lease sem que o bootstrap tenha sido criado
 * (processo interrompido entre `claimBootstrapFiles` e `ProjectBootstrap.create`).
 */
export async function reconcileOrphanBootstrapFiles(now: Date = new Date()): Promise<number> {
    await dbConnect()
    const leaseCutoff = new Date(now.getTime() - BOOTSTRAP_FILE_CLAIM_LEASE_MS)
    const claimed = (await ProjectBootstrapFile.distinct("bootstrapId", { bootstrapId: { $ne: null }, claimedAt: { $lte: leaseCutoff }, committed: { $ne: true } })) as (string | null)[]
    let released = 0
    for (const bootstrapId of claimed) {
        if (!bootstrapId || !Types.ObjectId.isValid(bootstrapId) || (await ProjectBootstrap.exists({ _id: bootstrapId }))) continue
        // `committed` fecha a corrida com um bootstrap criado logo depois do `exists`: o vínculo confirmado nunca é desfeito.
        const result = await ProjectBootstrapFile.updateMany({ bootstrapId, claimedAt: { $lte: leaseCutoff }, committed: { $ne: true } }, { $set: { bootstrapId: null, claimedAt: null } })
        released += result.modifiedCount
    }
    if (released) log().warn({ released }, "[project-bootstrap] vínculos de arquivos de referência sem bootstrap liberados")
    return released
}

/**
 * Libera os vínculos órfãos (envio interrompido entre o vínculo e a criação do bootstrap) e remove os
 * arquivos enviados e nunca usados num bootstrap há mais de 24 h (o metadado só sai depois do objeto).
 */
export async function cleanupPendingBootstrapFiles(now: Date = new Date()): Promise<{ removed: number; failed: number }> {
    await dbConnect()
    await reconcileOrphanBootstrapFiles(now)
    const cutoff = new Date(now.getTime() - BOOTSTRAP_FILE_PENDING_TTL_MS)
    const stale = await ProjectBootstrapFile.find({ bootstrapId: null, createdAt: { $lte: cutoff } }).select({ _id: 1 }).lean<Pick<IProjectBootstrapFile, "_id">[]>()
    let removed = 0
    let failed = 0
    for (const { _id } of stale) {
        const doc = await ProjectBootstrapFile.findOneAndUpdate({ _id, bootstrapId: null }, { $set: { deleting: true } }).lean<IProjectBootstrapFile>()
        if (!doc) continue
        if (await purgeBootstrapFile(doc)) removed += 1
        else failed += 1
    }
    if (removed || failed) log().info({ removed, failed }, "[project-bootstrap] limpeza dos arquivos de referência pendentes")
    return { removed, failed }
}

const cleanupState = globalThis as typeof globalThis & { __bootstrapFilesCleanupAt?: number }

/** Limpeza oportunista: no máximo uma vez por hora, disparada pelas reservas, sem atrasar a resposta. */
export async function cleanupPendingBootstrapFilesThrottled(now = Date.now()): Promise<void> {
    if (cleanupState.__bootstrapFilesCleanupAt && now - cleanupState.__bootstrapFilesCleanupAt < BOOTSTRAP_FILE_CLEANUP_INTERVAL_MS) return
    cleanupState.__bootstrapFilesCleanupAt = now
    await cleanupPendingBootstrapFiles(new Date(now)).catch((error: unknown) => log().warn({ err: errorText(error) }, "[project-bootstrap] falha na limpeza dos arquivos pendentes"))
}
