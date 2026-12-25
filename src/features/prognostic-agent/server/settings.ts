import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { Epic } from "@/lib/db/models/Epic"
import { PrognosticSettingsDoc, type IPrognosticSettings } from "@/lib/db/models/Prognostic"
import type { LocalUser } from "@/lib/local-user"
import { publishAppEvent } from "@/lib/pusher/channels"
import { PROGNOSTIC_SETTINGS_AUDIT_ENTITY, PROGNOSTIC_SETTINGS_EVENT } from "../constants"
import { resolveSettings } from "../logic/config"
import { DEFAULT_PROGNOSTIC_SETTINGS, prognosticSettingsSchema, type PrognosticSettings } from "../schemas"
import type { EpicSettingsDto } from "../types"

/** Configuração do agente e ajuste por épico. O ajuste é completo: não mistura campos com o padrão. */

const AGENT_ID = "agent"

/** Um registro que não atende mais ao schema volta ao padrão em vez de derrubar a tela. */
const parse = (doc: IPrognosticSettings | null) => (doc ? (prognosticSettingsSchema.safeParse(doc.settings).data ?? null) : null)

async function read(id: string) {
    await dbConnect()
    const doc = await PrognosticSettingsDoc.findById(id).lean<IPrognosticSettings | null>()
    return { settings: parse(doc), updatedAt: doc?.updatedAt.toISOString() ?? null }
}

export async function getAgentSettings(): Promise<{ settings: PrognosticSettings; isDefault: boolean; updatedAt: string | null }> {
    const { settings, updatedAt } = await read(AGENT_ID)
    return { settings: settings ?? DEFAULT_PROGNOSTIC_SETTINGS, isDefault: settings === null, updatedAt }
}

export async function getEpicSettings(epicId: string): Promise<EpicSettingsDto> {
    const [agent, epic] = await Promise.all([getAgentSettings(), read(epicId)])
    return { epicId, override: epic.settings, inherited: agent.settings, updatedAt: epic.updatedAt }
}

export async function settingsForRun(epicId: string, run?: PrognosticSettings | null) {
    const { override, inherited } = await getEpicSettings(epicId)
    return resolveSettings(inherited, override, run)
}

async function write(id: string, settings: PrognosticSettings | null, user: LocalUser): Promise<void> {
    const before = await PrognosticSettingsDoc.findById(id).lean<IPrognosticSettings | null>()
    if (settings) await PrognosticSettingsDoc.updateOne({ _id: id }, { $set: { settings, updatedAt: new Date(), updatedBy: { id: user.id, name: user.name } } }, { upsert: true })
    else if (before) await PrognosticSettingsDoc.deleteOne({ _id: id })
    else return
    await recordAudit({
        userId: user.id,
        entidade: PROGNOSTIC_SETTINGS_AUDIT_ENTITY,
        entidadeId: id,
        acao: !settings ? AcaoAuditoria.EXCLUIR : before ? AcaoAuditoria.ATUALIZAR : AcaoAuditoria.CRIAR,
        ...(before ? { antes: { configuracao: before.settings } } : {}),
        ...(settings ? { depois: { configuracao: settings } } : {}),
    })
    await publishAppEvent(PROGNOSTIC_SETTINGS_EVENT, { epicId: id === AGENT_ID ? null : id })
}

export async function saveAgentSettings(settings: PrognosticSettings, user: LocalUser) {
    await dbConnect()
    await write(AGENT_ID, settings, user)
    return getAgentSettings()
}

export async function saveEpicSettings(epicId: string, settings: PrognosticSettings | null, user: LocalUser): Promise<EpicSettingsDto> {
    await dbConnect()
    if (!(await Epic.exists({ taskId: epicId }))) throw new DomainError(404, "Épico não encontrado", "EPIC_NOT_FOUND")
    await write(epicId, settings, user)
    return getEpicSettings(epicId)
}
