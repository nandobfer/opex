import type { CredentialCreateInput, CredentialEntry, IntegrationInfo } from "@opencode/client"
import { DomainError } from "@/lib/api/route"
import { recordAudit, AcaoAuditoria } from "@/lib/audit/record"
import { clearAiCatalogCache } from "@nandobfer/integracoes/modules/integrations/ia/ai/catalog"
import { dbConnect } from "@/lib/db"
import { getLocalUser } from "@/lib/local-user"
import { loggerFor } from "@/lib/logger"
import { publishAppEvent } from "@/lib/pusher/channels"
import { OPENCODE_ACCOUNTS_AUDIT_ENTITY, OPENCODE_ACCOUNTS_UPDATED_EVENT } from "../constants"
import { applyRenewal, classifyImport, distinctProviders, type ClassifiedImportItem, type ImportIntegrationInfo } from "../import-logic"
import type { ExportedCredential, OpencodeExportDto, OpencodeImportFailureDto, OpencodeImportItemDto, OpencodeImportResultDto, RotationState } from "../types"
import { writeRotationOrder, writeRotationSelection } from "./multiaccount-rpc"
import { call, openSession, readRotation, toDomainError, type Session } from "./service"

/**
 * Exportar / Importar das contas do OpenCode (OPE-237) — SOMENTE servidor. Faz pelo `@opencode/client` as mesmas
 * chamadas do `opencode auth export` (`credential.list`) e do `opencode auth import` (`credential.create` com o id do
 * arquivo), sem shell, arquivo temporário ou sessão. Diferente do CLI, que ignora contas existentes, o Opex troca a
 * conta que mudou (remove + create com o mesmo id), com restauração da cópia se a gravação falhar. O JSON e os
 * segredos nunca vão para log, auditoria ou evento.
 */

const log = loggerFor({ module: "opencode-accounts" })

/** JSON igual ao do `opencode auth export` (todas as integrações). Lista vazia não é sucesso. */
export async function exportAccounts(): Promise<OpencodeExportDto> {
    const session = await openSession()
    const credentials = await call("credential.list", () => session.client.credential.list())
    if (credentials.length === 0) throw new DomainError(409, "Não há contas no OpenCode para exportar", "OPENCODE_EXPORT_EMPTY")
    const providers = distinctProviders(credentials)
    await dbConnect()
    await recordAudit({ userId: getLocalUser().id, entidade: OPENCODE_ACCOUNTS_AUDIT_ENTITY, entidadeId: "export", acao: AcaoAuditoria.EXECUTAR, depois: { operacao: "exportar", quantidade: credentials.length, providers } })
    log.info({ count: credentials.length }, "[opencode-accounts] Contas exportadas")
    return { json: JSON.stringify(credentials, null, 2), count: credentials.length, providers }
}

function toImportIntegration(integration: IntegrationInfo): ImportIntegrationInfo {
    const methodLabels: Record<string, string> = {}
    for (const method of integration.methods ?? []) {
        if ("id" in method && typeof method.id === "string" && typeof method.label === "string") methodLabels[method.id] = method.label
    }
    return { id: integration.id, name: integration.name, methodLabels }
}

async function classify(session: Session, entries: readonly ExportedCredential[]): Promise<{ items: ClassifiedImportItem[]; existing: CredentialEntry[] }> {
    const [existing, integrations] = await Promise.all([
        call("credential.list", () => session.client.credential.list()),
        call("integration.list", () => session.client.integration.list({ location: session.location })),
    ])
    return { items: classifyImport(entries, existing, integrations.data.map(toImportIntegration)), existing }
}

/** Pré-visualização: a situação de cada conta do arquivo, sem gravar nada e sem devolver segredos. */
export async function previewImport(entries: readonly ExportedCredential[]): Promise<OpencodeImportItemDto[]> {
    const session = await openSession()
    return (await classify(session, entries)).items.map(({ item }) => item)
}

const createInput = (id: string, entry: Pick<CredentialEntry, "integrationID" | "value">, label: string, activate: boolean): CredentialCreateInput => ({
    id,
    integrationID: entry.integrationID,
    label: label || undefined,
    value: entry.value as CredentialCreateInput["value"],
    activate,
})

const errorTag = (error: unknown): string => {
    const record = (error && typeof error === "object" ? error : {}) as { _tag?: unknown; name?: unknown }
    return typeof record._tag === "string" ? record._tag : typeof record.name === "string" ? record.name : ""
}

/** Conta criada por outro caminho entre a leitura e a gravação (o CLI também a ignora). */
const alreadyExists = (error: unknown) => /AlreadyExists|Conflict|Duplicate/i.test(errorTag(error))

type Outcome = "created" | "updated" | "unchanged"

async function applyItem(session: Session, { entry, action }: ClassifiedImportItem): Promise<Outcome> {
    const credential = session.client.credential
    if (action.kind === "none") return "unchanged"
    if (action.kind === "create") {
        try {
            await credential.create(createInput(entry.id, entry, entry.label, action.activate))
            return "created"
        } catch (error) {
            if (alreadyExists(error)) return "unchanged"
            throw toDomainError(error)
        }
    }
    if (action.kind === "rename") {
        await call("credential.update", () => credential.update({ credentialID: action.target.id, label: action.label }))
        return "updated"
    }
    // Troca: a cópia atual fica em memória e volta se a conta nova não for gravada. A conta nunca fica apagada.
    const { target, label } = action
    await call("credential.remove", () => credential.remove({ credentialID: target.id }))
    try {
        await credential.create(createInput(target.id, { integrationID: target.integrationID, value: entry.value }, label, target.active))
        return "updated"
    } catch (error) {
        try {
            await credential.create(createInput(target.id, target, target.label, target.active))
        } catch {
            log.error({ action: "import.restore", credentialId: target.id }, "[opencode-accounts] Não foi possível restaurar a conta depois da falha na importação")
            throw new DomainError(502, "A importação falhou e não foi possível restaurar a conta anterior: confira o OpenCode e adicione a conta de novo", "OPENCODE_IMPORT_RESTORE_FAILED")
        }
        throw toDomainError(error)
    }
}

/**
 * Remover e recriar a conta pode tirá-la da ordem ou das excluídas do opencode-multiaccount: regrava a ordem e as
 * contas fora de uso de antes, só quando mudaram. Sem o plugin, não faz nada.
 */
async function restoreRotation(session: Session, before: readonly RotationState[], integrationIds: ReadonlySet<string>) {
    if (integrationIds.size === 0 || before.length === 0) return
    const after = await readRotation(session)
    if (!after.available) return
    for (const integrationId of integrationIds) {
        const previous = before.find((state) => state.integrationID === integrationId)
        const current = after.states.find((state) => state.integrationID === integrationId)
        if (!previous || !current) continue
        try {
            const order = [...previous.order.filter((id) => current.order.includes(id)), ...current.order.filter((id) => !previous.order.includes(id))]
            if (order.join("|") !== current.order.join("|")) await writeRotationOrder(session.client, integrationId, order)
            for (const id of previous.excluded) {
                if (!current.excluded.includes(id) && current.order.includes(id) && id !== current.activeID) await writeRotationSelection(session.client, integrationId, id, false)
            }
        } catch {
            log.warn({ action: "import.rotation", integrationId }, "[opencode-accounts] Não foi possível regravar a rotação depois da importação")
        }
    }
}

/**
 * Grava as contas do arquivo (já sem as removidas na tela). Reclassifica no servidor e aplica, em sequência, só as
 * novas (create com o id do arquivo) e as que mudaram (rename ou troca). Falha de uma conta não interrompe as demais:
 * a resposta lista as que falharam (502 `OPENCODE_IMPORT_FAILED`), com as gravadas já valendo.
 */
export async function importAccounts(entries: readonly ExportedCredential[], renew: readonly string[] = []): Promise<OpencodeImportResultDto> {
    const session = await openSession()
    // Classifica com o valor original do arquivo e só depois aplica a renovação (com `expires: 1` a D3 a veria como mais antiga).
    const renewal = applyRenewal((await classify(session, entries)).items, renew)
    const items = renewal.items
    if (renewal.ignored > 0) log.info({ ignored: renewal.ignored }, "[opencode-accounts] Pedidos de renovação ignorados")
    const replacing = new Set(items.filter((item) => item.action.kind === "replace").map((item) => item.entry.integrationID))
    const before = replacing.size > 0 ? await readRotation(session) : { available: false, states: [] }

    const result: OpencodeImportResultDto = { created: 0, updated: 0, unchanged: 0, renewed: 0, failed: [] }
    const touched = new Set<string>()
    const replaced = new Set<string>()
    for (const item of items) {
        // A troca (remove + create) mexe na rotação mesmo quando falha e a cópia anterior é restaurada.
        if (item.action.kind === "replace") replaced.add(item.entry.integrationID)
        try {
            const outcome = await applyItem(session, item)
            result[outcome] += 1
            if (outcome !== "unchanged") touched.add(item.entry.integrationID)
            if (outcome !== "unchanged" && renewal.renewed.has(item.item.key)) result.renewed += 1
        } catch (error) {
            const domain = toDomainError(error)
            result.failed.push({ id: item.entry.id, label: item.item.label, message: domain.message } satisfies OpencodeImportFailureDto)
            log.warn({ action: "import", code: domain.code, integrationId: item.entry.integrationID }, "[opencode-accounts] Falha ao importar uma conta")
            if (domain.code === "OPENCODE_IMPORT_RESTORE_FAILED") touched.add(item.entry.integrationID)
        }
    }
    if (before.available) await restoreRotation(session, before.states, replaced)

    if (touched.size > 0) {
        const providers = [...touched]
        await dbConnect()
        await recordAudit({
            userId: getLocalUser().id,
            entidade: OPENCODE_ACCOUNTS_AUDIT_ENTITY,
            entidadeId: "import",
            acao: AcaoAuditoria.IMPORTAR,
            depois: { quantidade: result.created + result.updated, novas: result.created, atualizadas: result.updated, renovadas: result.renewed, falhas: result.failed.length, providers },
        })
        clearAiCatalogCache()
        for (const integrationId of providers) await publishAppEvent(OPENCODE_ACCOUNTS_UPDATED_EVENT, { integrationId })
    }
    log.info({ created: result.created, updated: result.updated, unchanged: result.unchanged, renewed: result.renewed, failed: result.failed.length }, "[opencode-accounts] Importação concluída")

    if (result.failed.length > 0) {
        const saved = result.created + result.updated
        const message = `${result.failed.length === 1 ? "1 conta não foi importada" : `${result.failed.length} contas não foram importadas`}${saved > 0 ? ` (${saved} gravada${saved === 1 ? "" : "s"})` : ""}: ${result.failed[0]!.message}`
        throw new DomainError(502, message, "OPENCODE_IMPORT_FAILED", result)
    }
    return result
}
