import { Integration } from "@nandobfer/integracoes/mongoose"
import { decryptSecret, encryptSecret, isEncryptedSecret } from "@/lib/crypto/secretBox"
import { logger } from "@/lib/logger"
import { hostOfUrl } from "@/lib/ssh/fingerprint"
import { inspectPrivateKeyText } from "@/lib/ssh/parse-key"
import { normalizePrivateKey } from "@/lib/ssh/private-key"
import { OPEX_SERVER_NAME } from "@/features/environments/constants"
import { DEFAULT_ENVIRONMENTS_SETTINGS, environmentsSettingsSchema, type EnvironmentsSettings } from "@/features/environments/schemas"
import { EnvironmentServer, EnvironmentsState, type IEnvironmentServer, type ServerKeyInfo } from "@/features/environments/server/models"

/**
 * OPE-241: cria o **Servidor do Opex** (o servidor dos ambientes de hoje) com o SSH da integração do OpenCode
 * (`ai_opencode`: host, porta, usuário, chave privada e impressão digital confiada) e as configurações de
 * Ambientes (`environments_state.settings`).
 *
 * Não altera nada que já existe: com o servidor criado, não faz nada; `environments_state.settings` fica
 * intacto (a prévia divide o banco com a produção, que continua lendo esse campo). A chave é decifrada só em
 * memória e gravada numa caixa nova (trocar uma não muda a outra). Sem SSH na integração, o servidor nasce
 * incompleto. Falha de banco é relançada (a migração não fica marcada como feita).
 */

const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/

function legacySettings(raw: Record<string, unknown> | null | undefined): EnvironmentsSettings {
    if (!raw) return DEFAULT_ENVIRONMENTS_SETTINGS
    const parsed = environmentsSettingsSchema.safeParse({ ...DEFAULT_ENVIRONMENTS_SETTINGS, ...raw })
    return parsed.success ? parsed.data : DEFAULT_ENVIRONMENTS_SETTINGS
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)

async function copiedKey(box: unknown): Promise<{ privateKey: IEnvironmentServer["privateKey"]; keyInfo: ServerKeyInfo | null; problem: string | null }> {
    if (!isEncryptedSecret(box)) return { privateKey: null, keyInfo: null, problem: "chave privada" }
    let plain: string
    try {
        plain = normalizePrivateKey(decryptSecret(box))
    } catch {
        return { privateKey: null, keyInfo: null, problem: "chave privada (não foi possível decifrar)" }
    }
    if (!plain) return { privateKey: null, keyInfo: null, problem: "chave privada" }
    try {
        const info = await inspectPrivateKeyText(plain)
        return { privateKey: encryptSecret(plain), keyInfo: { type: info.type, fingerprint: info.fingerprint, fileName: null, encrypted: info.encrypted }, problem: null }
    } catch {
        return { privateKey: null, keyInfo: null, problem: "chave privada (formato não reconhecido)" }
    }
}

export async function seedOpexEnvironmentServer(): Promise<"created" | "exists"> {
    if (await EnvironmentServer.exists({ kind: "opex" })) return "exists"
    const [integration, state] = await Promise.all([
        Integration.findOne({ integrationId: "ai_opencode" }).lean() as Promise<{ publicValues?: Record<string, unknown>; secretValues?: Record<string, unknown> } | null>,
        EnvironmentsState.findOne({ key: "default" }).lean<{ settings?: Record<string, unknown> | null; builder?: Record<string, unknown> | null; builderPending?: unknown; builderLastAction?: unknown }>(),
    ])
    const values = integration?.publicValues ?? {}
    const host = text(values.sshHost) ?? hostOfUrl(text(values.baseUrl))
    const username = text(values.sshUser)
    const port = Number(values.sshPort) || 22
    const fingerprint = text(values.sshHostFingerprint)
    const key = await copiedKey(integration?.secretValues?.sshPrivateKey)
    const now = new Date()
    try {
        await EnvironmentServer.create({
            kind: "opex",
            name: OPEX_SERVER_NAME,
            host,
            port,
            username,
            authKind: "key",
            password: null,
            privateKey: key.privateKey,
            passphrase: null,
            keyInfo: key.keyInfo,
            hostFingerprint: fingerprint && FINGERPRINT.test(fingerprint) ? fingerprint : null,
            hostKeyMismatch: null,
            identityRevision: 0,
            lastTest: null,
            settings: legacySettings(state?.settings),
            // OPE-242: o builder passa a ser por servidor (o de `environments_state` vira o do Servidor do Opex).
            builder: state?.builder ?? null,
            builderPending: (state?.builderPending as IEnvironmentServer["builderPending"]) ?? null,
            builderLastAction: (state?.builderLastAction as IEnvironmentServer["builderLastAction"]) ?? null,
            createdAt: now,
            updatedAt: now,
        })
    } catch (error) {
        // Outro processo criou ao mesmo tempo (índice único do Servidor do Opex).
        if (error && typeof error === "object" && (error as { code?: unknown }).code === 11000) return "exists"
        throw error
    }
    const missing = [!host && "host", !username && "usuário", key.problem].filter((item): item is string => Boolean(item))
    if (missing.length) logger.warn({ missing }, "[migration] Servidor do Opex criado incompleto: falta configurar em Ambientes › Servidores")
    else logger.info("[migration] Servidor do Opex criado com o SSH da integração do OpenCode")
    return "created"
}
