import { isValidObjectId } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, recordAudit, recordAuditStrict } from "@/lib/db"
import { decryptSecret, encryptSecret, type EncryptedSecret } from "@/lib/crypto/secretBox"
import { publishAppEvent } from "@/lib/pusher/channels"
import { dockerProblem } from "@/lib/ssh/errors"
import { inspectPrivateKeyText, PrivateKeyError, type InspectedKey } from "@/lib/ssh/parse-key"
import { normalizePrivateKey } from "@/lib/ssh/private-key"
import { seedOpexEnvironmentServer } from "@/lib/db/migrations/seed-opex-environment-server"
import { quote } from "@/features/local-docker/commands"
import type { HostRunner } from "@/features/local-docker/server/shell"
import { ENVIRONMENT_SERVERS_AUDIT_ENTITY, ENVIRONMENT_SERVERS_EVENT } from "../constants"
import { DEFAULT_ENVIRONMENTS_SETTINGS, environmentsSettingsSchema, type EnvironmentsSettings } from "../schemas"
import { credentialProblem, serverTargetKey, type EnvironmentServerInput, type InspectKeyInput, type ServerSecretField, type ServerTestInput } from "../server-schemas"
import { serverMismatchReason, serverReadiness } from "../server-view"
import type { ConnectionTestDto, ConnectionTestStepDto, EnvironmentServerDto, KeyInspectDto } from "../types"
import { Environment, EnvironmentDeploy, EnvironmentServer, environmentsDb, type IEnvironment, type IEnvironmentDeploy, type IEnvironmentServer } from "./models"
import { connectSsh, execOnClient, HostConnectionLostError, HostKeyMismatchError, probeHostFingerprint, type SshCredentials } from "./ssh-client"
import { createSshRunner, invalidateSshConnection, wrapCommand, type SshTarget } from "./ssh-runner"

/**
 * Servidores dos ambientes (OPE-241): cadastro, prontidão, Testar conexão, inspeção da chave, revelar um segredo
 * e o executor SSH do Servidor do Opex. Senha, chave e passphrase ficam cifradas e nunca vão para DTO, log,
 * auditoria nem evento (o "Visualizar" do dono é a única saída, auditada como `REVELAR_SEGREDO`).
 */

export type ServerAction = "created" | "updated" | "deleted" | "tested"

const serverLog = async () => (await import("./settings")).envLog

async function publishServer(id: string, action: ServerAction, isOpex: boolean): Promise<void> {
    await publishAppEvent(ENVIRONMENT_SERVERS_EVENT, { id, action })
    // O Servidor do Opex dá os links das portas e a prontidão da lista de ambientes (e do portal).
    if (isOpex) await (await import("./settings")).publishEnvironment(null, "settings")
}

const iso = (value: Date | string) => new Date(value).toISOString()

function readinessOf(doc: IEnvironmentServer) {
    return serverReadiness({ host: doc.host, username: doc.username, authKind: doc.authKind, hasPassword: Boolean(doc.password), hasPrivateKey: Boolean(doc.privateKey), hostFingerprint: doc.hostFingerprint, hostKeyMismatch: doc.hostKeyMismatch })
}

export function settingsOfServer(doc: Pick<IEnvironmentServer, "settings"> | null): EnvironmentsSettings {
    if (!doc?.settings) return DEFAULT_ENVIRONMENTS_SETTINGS
    const parsed = environmentsSettingsSchema.safeParse({ ...DEFAULT_ENVIRONMENTS_SETTINGS, ...doc.settings })
    return parsed.success ? parsed.data : DEFAULT_ENVIRONMENTS_SETTINGS
}

export function toServerDto(doc: IEnvironmentServer, environments: { id: string; name: string }[]): EnvironmentServerDto {
    const { readiness, reason } = readinessOf(doc)
    return {
        id: String(doc._id),
        kind: doc.kind,
        isDefault: doc.kind === "opex",
        name: doc.name,
        host: doc.host,
        port: doc.port,
        username: doc.username,
        authKind: doc.authKind,
        hasPassword: Boolean(doc.password),
        hasPrivateKey: Boolean(doc.privateKey),
        hasPassphrase: Boolean(doc.passphrase),
        keyInfo: doc.keyInfo ?? null,
        hostFingerprint: doc.hostFingerprint,
        hostKeyMismatch: doc.hostKeyMismatch ? { fingerprint: doc.hostKeyMismatch.fingerprint, detectedAt: iso(doc.hostKeyMismatch.detectedAt) } : null,
        lastTest: doc.lastTest ? { ...doc.lastTest, at: iso(doc.lastTest.at) } : null,
        settings: settingsOfServer(doc),
        readiness,
        reason,
        environmentCount: environments.length,
        environments,
        createdAt: iso(doc.createdAt),
        updatedAt: iso(doc.updatedAt),
    }
}

/** Visão da auditoria: campos públicos e só o que mudou na credencial (nunca o valor). */
function auditView(doc: Pick<IEnvironmentServer, "name" | "host" | "port" | "username" | "authKind" | "keyInfo" | "password" | "passphrase" | "hostFingerprint" | "settings">) {
    return {
        nome: doc.name,
        host: doc.host,
        porta: doc.port,
        usuario: doc.username,
        credencial: { tipo: doc.authKind, chave: doc.keyInfo?.fingerprint ?? null, senha: doc.password ? "definida" : null, passphrase: doc.passphrase ? "definida" : null },
        identidade: doc.hostFingerprint,
        configuracoes: doc.settings,
    }
}

/** Servidor do Opex (criado pela migração; recriado aqui se faltar). */
export async function loadOpexServerDoc(): Promise<IEnvironmentServer> {
    await environmentsDb()
    let doc = await EnvironmentServer.findOne({ kind: "opex" }).lean<IEnvironmentServer>()
    if (!doc) {
        await seedOpexEnvironmentServer()
        doc = await EnvironmentServer.findOne({ kind: "opex" }).lean<IEnvironmentServer>()
    }
    if (!doc) throw new DomainError(500, "O Servidor do Opex não existe: reinicie o app para a migração criá-lo", "ENV_SERVER_MISSING")
    return doc
}

export async function loadServerDoc(id: string): Promise<IEnvironmentServer> {
    if (!isValidObjectId(id)) throw new DomainError(404, "Servidor não encontrado", "ENV_SERVER_NOT_FOUND")
    await environmentsDb()
    const doc = await EnvironmentServer.findById(id).lean<IEnvironmentServer>()
    if (!doc) throw new DomainError(404, "Servidor não encontrado", "ENV_SERVER_NOT_FOUND")
    return doc
}

/**
 * Ambientes que ainda dependem do servidor (OPE-242, F1): o salvo, onde está implantado, a origem pendente de um mover e
 * os deploys em andamento (destino ou origem). Sem o cadastro, o Opex perderia o acesso para derrubar o que roda lá.
 */
async function environmentsReferencing(id: string): Promise<{ id: string; name: string }[]> {
    const [envs, running] = await Promise.all([
        Environment.find().select({ name: 1, serverId: 1, deployedOn: 1, pendingOrigin: 1 }).sort({ name: 1 }).lean<Pick<IEnvironment, "_id" | "name" | "serverId" | "deployedOn" | "pendingOrigin">[]>(),
        EnvironmentDeploy.find({ status: "running" }).select({ environmentId: 1, serverId: 1, fromServerId: 1 }).lean<Pick<IEnvironmentDeploy, "environmentId" | "serverId" | "fromServerId">[]>(),
    ])
    const busy = new Set(running.filter((deploy) => deploy.serverId === id || deploy.fromServerId === id).map((deploy) => String(deploy.environmentId)))
    return envs.filter((env) => env.serverId === id || env.deployedOn?.serverId === id || env.pendingOrigin?.serverId === id || busy.has(String(env._id))).map((env) => ({ id: String(env._id), name: env.name }))
}

/** Ambientes de cada servidor (sem `serverId` = Servidor do Opex). */
async function environmentsByServer(opexId: string): Promise<Map<string, { id: string; name: string }[]>> {
    const envs = await Environment.find().select({ name: 1, serverId: 1 }).sort({ name: 1 }).lean<Pick<IEnvironment, "_id" | "name" | "serverId">[]>()
    const map = new Map<string, { id: string; name: string }[]>()
    for (const env of envs) {
        const key = env.serverId || opexId
        map.set(key, [...(map.get(key) ?? []), { id: String(env._id), name: env.name }])
    }
    return map
}

export async function listServers(): Promise<EnvironmentServerDto[]> {
    const opex = await loadOpexServerDoc()
    const docs = await EnvironmentServer.find().lean<IEnvironmentServer[]>()
    const byServer = await environmentsByServer(String(opex._id))
    return docs
        .map((doc) => toServerDto(doc, byServer.get(String(doc._id)) ?? []))
        .sort((a, b) => (a.isDefault === b.isDefault ? a.name.localeCompare(b.name, "pt-BR") : a.isDefault ? -1 : 1))
}

export async function getServer(id: string): Promise<EnvironmentServerDto> {
    const opex = await loadOpexServerDoc()
    const doc = await loadServerDoc(id)
    return toServerDto(doc, (await environmentsByServer(String(opex._id))).get(id) ?? [])
}

const decrypt = (box: EncryptedSecret | null | undefined) => (box ? decryptSecret(box) : null)

const keyError = (error: unknown): DomainError => {
    if (error instanceof PrivateKeyError) return new DomainError(422, error.message, "ENV_SERVER_KEY_INVALID", { field: "privateKey" })
    return error instanceof DomainError ? error : new DomainError(422, "Não foi possível ler a chave privada: envie a chave de novo (OpenSSH ou PEM)", "ENV_SERVER_KEY_INVALID", { field: "privateKey" })
}

/** Confere a chave (e a passphrase) antes de gravar ou conectar. */
async function checkedKey(key: string, passphrase: string | null): Promise<InspectedKey> {
    let info: InspectedKey
    try {
        info = await inspectPrivateKeyText(key, passphrase)
    } catch (error) {
        throw keyError(error)
    }
    if (info.encrypted && !passphrase) throw new DomainError(422, "A chave é protegida por senha: informe a passphrase da chave", "ENV_SERVER_PASSPHRASE_REQUIRED", { field: "passphrase" })
    if (info.passphraseOk === false) throw new DomainError(422, "A passphrase não abre esta chave: confira e digite de novo", "ENV_SERVER_PASSPHRASE_WRONG", { field: "passphrase" })
    return info
}

/** Segredos a gravar (cifrados) a partir do que veio e do que está salvo. */
async function secretChanges(input: EnvironmentServerInput, saved: IEnvironmentServer | null): Promise<Partial<IEnvironmentServer>> {
    const changes: Partial<IEnvironmentServer> = {}
    const sameKind = Boolean(saved && saved.authKind === input.authKind)
    if (input.authKind === "password") {
        if (input.password) changes.password = encryptSecret(input.password)
        if (!sameKind) Object.assign(changes, { privateKey: null, passphrase: null, keyInfo: null })
        return changes
    }
    if (!sameKind) changes.password = null
    const newKey = input.privateKey?.trim() ? normalizePrivateKey(input.privateKey) : null
    const newPassphrase = input.passphrase ? input.passphrase : null
    if (!newKey && !newPassphrase) return changes
    const key = newKey ?? (sameKind ? decrypt(saved?.privateKey) : null)
    if (!key) {
        if (newPassphrase) throw new DomainError(422, "Envie a chave privada antes da passphrase", "ENV_SERVER_KEY_REQUIRED", { field: "privateKey" })
        return changes
    }
    const passphrase = newPassphrase ?? (sameKind ? decrypt(saved?.passphrase) : null)
    const info = await checkedKey(key, passphrase)
    if (newKey) {
        changes.privateKey = encryptSecret(key)
        changes.keyInfo = { type: info.type, fingerprint: info.fingerprint, fileName: input.privateKeyFileName ?? null, encrypted: info.encrypted }
    }
    changes.passphrase = info.encrypted && passphrase ? encryptSecret(passphrase) : null
    return changes
}

function assertCredential(input: EnvironmentServerInput, saved: IEnvironmentServer | null): void {
    const problem = credentialProblem(input, saved ? { authKind: saved.authKind, hasPassword: Boolean(saved.password), hasPrivateKey: Boolean(saved.privateKey) } : null)
    if (problem) throw new DomainError(422, problem.message, "ENV_SERVER_CREDENTIAL_REQUIRED", { field: problem.field })
}

export async function createServer(input: EnvironmentServerInput, actorId: string): Promise<EnvironmentServerDto> {
    await environmentsDb()
    assertCredential(input, null)
    const secrets = await secretChanges(input, null)
    if (input.hostFingerprint) assertFingerprintTarget(input)
    const now = new Date()
    const created = await EnvironmentServer.create({
        kind: "custom",
        name: input.name,
        host: input.host,
        port: input.port,
        username: input.username,
        authKind: input.authKind,
        password: null,
        privateKey: null,
        passphrase: null,
        keyInfo: null,
        ...secrets,
        hostFingerprint: input.hostFingerprint ?? null,
        hostKeyMismatch: null,
        identityRevision: 0,
        lastTest: null,
        settings: input.settings,
        createdAt: now,
        updatedAt: now,
    })
    const doc = (await EnvironmentServer.findById(created._id).lean<IEnvironmentServer>())!
    const id = String(doc._id)
    await recordAudit({ userId: actorId, entidade: ENVIRONMENT_SERVERS_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.CRIAR, depois: auditView(doc) })
    ;(await serverLog()).info({ id, host: doc.host }, "[environments] Servidor criado")
    await publishServer(id, "created", false)
    return toServerDto(doc, [])
}

/**
 * Edita: segredo vazio mantém o salvo; trocar o tipo de autenticação exige a credencial nova e apaga a do tipo
 * anterior; mudar host ou porta sem uma impressão digital nova limpa a identidade confiada; mudar a conexão ou a
 * credencial descarta o último teste (ele era de outra configuração).
 *
 * Concorrência: a edição vale só sobre a versão que foi lida (`expectedUpdatedAt` do formulário ou da ferramenta e,
 * entre a leitura e a gravação, o `updatedAt` lido aqui). Outra gravação no meio responde 409
 * `ENV_SERVER_CONFLICT`, sem gravar nada: as decisões sobre a credencial (manter, apagar) foram tomadas sobre a
 * versão lida e não podem ser aplicadas sobre outra.
 */
export async function updateServer(id: string, input: EnvironmentServerInput, actorId: string): Promise<EnvironmentServerDto> {
    const saved = await loadServerDoc(id)
    if (input.expectedUpdatedAt && input.expectedUpdatedAt !== iso(saved.updatedAt)) throw serverConflict()
    assertCredential(input, saved)
    const secrets = await secretChanges(input, saved)
    const hostChanged = saved.host !== input.host || saved.port !== input.port
    let hostFingerprint = input.hostFingerprint ?? null
    if (hostChanged && hostFingerprint === saved.hostFingerprint) hostFingerprint = null
    const identityChanged = hostChanged || hostFingerprint !== saved.hostFingerprint
    if (hostFingerprint && hostFingerprint !== saved.hostFingerprint) assertFingerprintTarget(input)
    const connectionChanged = hostChanged || identityChanged || saved.username !== input.username || saved.authKind !== input.authKind || Object.keys(secrets).length > 0
    const set: Partial<IEnvironmentServer> = {
        name: input.name,
        host: input.host,
        port: input.port,
        username: input.username,
        authKind: input.authKind,
        ...secrets,
        hostFingerprint,
        ...(identityChanged ? { hostKeyMismatch: null, identityRevision: identityRevisionOf(saved) + 1 } : {}),
        ...(connectionChanged ? { lastTest: null } : {}),
        settings: input.settings,
        // Sempre maior que a lida (duas gravações no mesmo milissegundo continuam distinguíveis).
        updatedAt: new Date(Math.max(Date.now(), new Date(saved.updatedAt).getTime() + 1)),
    }
    const written = await EnvironmentServer.updateOne({ _id: id, updatedAt: saved.updatedAt }, { $set: set })
    if (written.matchedCount === 0) throw serverConflict()
    const doc = (await EnvironmentServer.findById(id).lean<IEnvironmentServer>())!
    await recordAudit({ userId: actorId, entidade: ENVIRONMENT_SERVERS_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.ATUALIZAR, antes: auditView(saved), depois: auditView(doc) })
    ;(await serverLog()).info({ id, host: doc.host, identityChanged }, "[environments] Servidor salvo")
    forgetServer(id)
    await publishServer(id, "updated", doc.kind === "opex")
    return getServer(id)
}

/**
 * Impressão digital nova (confiada pela tela): só vale para o destino que a confirmou (`hostFingerprintTarget`, o
 * `host:porta` testado). Confiar em A e trocar o host para B antes de salvar é recusado, sem gravar a identidade de A em B.
 */
function assertFingerprintTarget(input: Pick<EnvironmentServerInput, "host" | "port" | "hostFingerprintTarget">): void {
    if (input.hostFingerprintTarget === serverTargetKey(input.host, input.port)) return
    throw new DomainError(422, `A identidade confiada não foi confirmada para ${input.host}:${input.port}: use Testar conexão neste endereço e confie de novo.`, "ENV_SERVER_FINGERPRINT_UNCONFIRMED", { field: "hostFingerprint" })
}

/** Revisão da identidade SSH (servidores anteriores ao campo contam como 0). */
const identityRevisionOf = (doc: Pick<IEnvironmentServer, "identityRevision">) => doc.identityRevision ?? 0

const serverConflict = () =>
    new DomainError(409, "O servidor foi alterado em outro lugar enquanto você editava: recarregue para ver a versão atual e salve de novo", "ENV_SERVER_CONFLICT")

/** Remove: o Servidor do Opex nunca; um servidor com ambientes, também não (com a lista). */
export async function deleteServer(id: string, actorId: string): Promise<void> {
    const doc = await loadServerDoc(id)
    if (doc.kind === "opex") throw new DomainError(422, "O Servidor do Opex não pode ser removido", "ENV_SERVER_DEFAULT")
    const environments = await environmentsReferencing(id)
    if (environments.length) {
        throw new DomainError(409, `O servidor ainda é usado por ${environments.length === 1 ? "1 ambiente" : `${environments.length} ambientes`} (${environments.map((env) => env.name).join(", ")}): mova, implante a troca de servidor ou apague esses ambientes antes de remover o servidor`, "ENV_SERVER_IN_USE", { environments })
    }
    await EnvironmentServer.deleteOne({ _id: id })
    await recordAudit({ userId: actorId, entidade: ENVIRONMENT_SERVERS_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.EXCLUIR, antes: auditView(doc) })
    ;(await serverLog()).info({ id }, "[environments] Servidor removido")
    forgetServer(id)
    await publishServer(id, "deleted", false)
}

/** "Visualizar" do dono: decifra um segredo na hora e audita (`REVELAR_SEGREDO`, só o nome do campo). Sem evento nem log do valor. */
export async function revealServerSecret(id: string, field: ServerSecretField, actorId: string): Promise<{ field: ServerSecretField; value: string }> {
    const doc = await loadServerDoc(id)
    const box = doc[field]
    if (!box) throw new DomainError(404, "Não há valor salvo neste campo", "ENV_SERVER_SECRET_EMPTY")
    const value = decryptSecret(box)
    // O valor só sai com o registro gravado: falha na auditoria não revela nada.
    try {
        await recordAuditStrict({ userId: actorId, entidade: ENVIRONMENT_SERVERS_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.REVELAR_SEGREDO, depois: { campo: field } })
    } catch (error) {
        ;(await serverLog()).error({ err: error instanceof Error ? error.message : String(error), id, campo: field }, "[environments] Falha ao auditar o Visualizar: valor não revelado")
        throw new DomainError(503, "Não foi possível registrar o acesso na auditoria: o valor não foi mostrado. Tente de novo.", "ENV_SERVER_REVEAL_AUDIT_FAILED")
    }
    return { field, value }
}

/** Tipo, impressão digital e conferência da passphrase (nada gravado nem registrado). */
export async function inspectPrivateKey(input: InspectKeyInput): Promise<KeyInspectDto> {
    try {
        const info = await inspectPrivateKeyText(input.privateKey, input.passphrase || null)
        return { type: info.type, fingerprint: info.fingerprint, encrypted: info.encrypted, passphraseOk: info.passphraseOk }
    } catch (error) {
        throw keyError(error)
    }
}

/** Mesma conexão que a salva e sem segredo novo: o teste conta como o "último teste" do servidor. */
function sameAsSaved(saved: IEnvironmentServer | null, draft: EnvironmentServerInput): saved is IEnvironmentServer {
    return Boolean(saved && saved.host === draft.host && saved.port === draft.port && saved.username === draft.username && saved.authKind === draft.authKind && !draft.password && !draft.privateKey?.trim() && !draft.passphrase)
}

function testCredentials(draft: EnvironmentServerInput, saved: IEnvironmentServer | null): SshCredentials | null {
    const sameKind = saved?.authKind === draft.authKind
    if (draft.authKind === "password") {
        const password = draft.password || (sameKind ? decrypt(saved?.password) : null)
        return password ? { host: draft.host, port: draft.port, username: draft.username, auth: "password", password } : null
    }
    const privateKey = draft.privateKey?.trim() ? normalizePrivateKey(draft.privateKey) : sameKind ? decrypt(saved?.privateKey) : null
    if (!privateKey) return null
    const passphrase = draft.passphrase || (sameKind ? decrypt(saved?.passphrase) : null)
    return { host: draft.host, port: draft.port, username: draft.username, auth: "key", privateKey, passphrase }
}

const failure = (input: { code: string; message: string; steps: ConnectionTestStepDto[]; fingerprint?: string | null; needsTrust?: boolean; mismatch?: boolean }): ConnectionTestDto => ({
    ok: false,
    steps: input.steps,
    code: input.code,
    message: input.message,
    fingerprint: input.fingerprint ?? null,
    needsTrust: input.needsTrust ?? false,
    mismatch: input.mismatch ?? false,
    docker: null,
    compose: null,
    recorded: false,
})

/** Comando que confere a pasta base: existe e é gravável, ou dá para criar no `$HOME`. */
export const baseDirCheckCommand = (baseDir: string) => `d="$HOME"/${quote(baseDir)}; if [ -e "$d" ]; then [ -w "$d" ] && echo writable || echo readonly; else [ -w "$HOME" ] && echo creatable || echo home-readonly; fi`

/**
 * Testar conexão (o rascunho do formulário): lê a impressão digital do host, confere com a confiada (ou a que o
 * dono está confiando), conecta e roda `docker version`, `docker compose version` e a conferência da pasta base.
 * Os erros dizem o que fazer. Teste do servidor salvo, sem mudanças na conexão, vira o "último teste".
 */
export async function testServerConnection(input: ServerTestInput): Promise<ConnectionTestDto> {
    const saved = input.serverId ? await loadServerDoc(input.serverId) : null
    const draft = input.server
    // É a configuração salva (mesma conexão, mesma identidade, sem segredo novo nem confiança nova): o resultado,
    // sucesso ou falha em qualquer passo, vira o último teste do servidor.
    const recordable = sameAsSaved(saved, draft) && (draft.hostFingerprint ?? null) === saved.hostFingerprint && (!input.trustFingerprint || input.trustFingerprint === saved.hostFingerprint)
    const done = (result: ConnectionTestDto) => (recordable && saved ? recordTest(saved, result) : Promise.resolve(result))
    const creds = testCredentials(draft, saved)
    if (!creds) return done(failure({ code: "ENV_SERVER_CREDENTIAL_REQUIRED", message: draft.authKind === "key" ? "Envie a chave privada para testar" : "Informe a senha para testar", steps: [{ label: "Credencial", ok: false, detail: draft.authKind === "key" ? "Envie a chave privada SSH" : "Informe a senha SSH" }] }))
    if (creds.auth === "key") {
        try {
            await checkedKey(creds.privateKey!, creds.passphrase ?? null)
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            return done(failure({ code: error instanceof DomainError ? (error.code ?? "ENV_SERVER_KEY_INVALID") : "ENV_SERVER_KEY_INVALID", message, steps: [{ label: "Chave privada", ok: false, detail: message }] }))
        }
    }
    let observed: string
    try {
        observed = await probeHostFingerprint(draft.host, draft.port, draft.username)
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return done(failure({ code: error instanceof DomainError ? (error.code ?? "SSH_FAILED") : "SSH_FAILED", message, steps: [{ label: "Conexão SSH", ok: false, detail: message }] }))
    }
    const expected = input.trustFingerprint ?? draft.hostFingerprint ?? null
    if (!expected) {
        return done(failure({ code: "ENV_SERVER_UNTRUSTED", message: "Confira a impressão digital do servidor e confie nela para continuar", fingerprint: observed, needsTrust: true, steps: [{ label: "Identidade do servidor", ok: false, detail: `O servidor apresentou ${observed}: confira e confie para continuar` }] }))
    }
    if (expected !== observed) {
        if (recordable && saved) await recordHostKeyMismatch(String(saved._id), observed, { identityRevision: identityRevisionOf(saved), expected: saved.hostFingerprint })
        return done(failure({ code: "ENV_SERVER_HOST_KEY_MISMATCH", message: serverMismatchReason(observed), fingerprint: observed, needsTrust: true, mismatch: true, steps: [{ label: "Identidade do servidor", ok: false, detail: `Esperado ${expected}, recebido ${observed}` }] }))
    }
    const steps: ConnectionTestStepDto[] = []
    let client
    try {
        client = await connectSsh(creds, expected)
    } catch (error) {
        const message = error instanceof HostKeyMismatchError ? serverMismatchReason(error.fingerprint) : error instanceof Error ? error.message : String(error)
        const code = error instanceof DomainError ? (error.code ?? "SSH_FAILED") : error instanceof HostKeyMismatchError ? "ENV_SERVER_HOST_KEY_MISMATCH" : "SSH_FAILED"
        return done(failure({ code, message, fingerprint: observed, steps: [{ label: "Conexão SSH", ok: false, detail: message }] }))
    }
    let result: ConnectionTestDto
    // Passo em andamento (uma queda de conexão no meio vira a falha dele, registrada como o último teste).
    let current = "Docker"
    try {
        steps.push({ label: "Conexão SSH", ok: true, detail: `${creds.username}@${creds.host}:${creds.port} · identidade ${expected}` })
        const exec = (label: string, command: string) => {
            current = label
            const wrapped = wrapCommand(command, 20_000)
            return execOnClient(client!, wrapped.command, { deadlineMs: 30_000, maxOutput: 20_000, stdin: wrapped.stdin })
        }
        const docker = await exec("Docker", "docker version --format '{{.Server.Version}}'")
        const dockerIssue = dockerProblem("docker", docker, creds.username)
        steps.push({ label: "Docker", ok: !dockerIssue, detail: dockerIssue ? dockerIssue.message : `docker ${docker.output.split("\n").pop()?.trim() || "no ar"}` })
        const compose = await exec("Docker Compose", "docker compose version --short")
        const composeIssue = dockerProblem("compose", compose, creds.username)
        steps.push({ label: "Docker Compose", ok: !composeIssue, detail: composeIssue ? composeIssue.message : `compose ${compose.output.split("\n").pop()?.trim() || "no ar"}` })
        const dir = await exec("Pasta base", baseDirCheckCommand(draft.settings.baseDir))
        const dirState = dir.output.trim().split("\n").pop()
        const dirOk = dir.exitCode === 0 && (dirState === "writable" || dirState === "creatable")
        steps.push({ label: "Pasta base", ok: dirOk, detail: dirOk ? (dirState === "creatable" ? `~/${draft.settings.baseDir} será criada no primeiro deploy` : `~/${draft.settings.baseDir} com permissão de escrita`) : `O usuário ${creds.username} não consegue gravar em ~/${draft.settings.baseDir}: use o mesmo usuário do OpenCode ou ajuste a permissão da pasta` })
        const issue = dockerIssue ?? composeIssue
        const ok = steps.every((step) => step.ok)
        result = {
            ok,
            steps,
            code: issue?.code ?? (dirOk ? null : "ENV_SERVER_BASE_DIR"),
            message: ok ? "Conexão e Docker funcionando" : (steps.find((step) => !step.ok)?.detail ?? "Falhou"),
            fingerprint: observed,
            needsTrust: false,
            mismatch: false,
            docker: dockerIssue ? null : docker.output.split("\n").pop()?.trim() || null,
            compose: composeIssue ? null : compose.output.split("\n").pop()?.trim() || null,
            recorded: false,
        }
    } catch (error) {
        const message = error instanceof HostConnectionLostError ? `A conexão SSH caiu durante o passo ${current}: confira a rede e o servidor e teste de novo` : `O passo ${current} falhou: ${error instanceof Error ? error.message : String(error)}`
        result = failure({ code: error instanceof HostConnectionLostError ? "SSH_CONNECTION_LOST" : "SSH_FAILED", message, fingerprint: observed, steps: [...steps, { label: current, ok: false, detail: message }] })
    } finally {
        client.end()
    }
    return done(result)
}

async function recordTest(saved: IEnvironmentServer, result: ConnectionTestDto): Promise<ConnectionTestDto> {
    const id = String(saved._id)
    const lastTest = { ok: result.ok, at: new Date(), code: result.code, message: result.message, docker: result.docker, compose: result.compose }
    // Só vale para a versão testada: salvo no meio do teste, o resultado era de outra configuração.
    const written = await EnvironmentServer.updateOne({ _id: id, updatedAt: saved.updatedAt }, { $set: { lastTest, ...(result.ok ? { hostKeyMismatch: null } : {}) } })
    if (written.matchedCount === 0) return result
    forgetServer(id, { keepConnection: true })
    await publishServer(id, "tested", saved.kind === "opex")
    return { ...result, recorded: true }
}

/** Uma conexão achou outra impressão digital: as ações param até o dono confiar de novo. */
/**
 * Uma conexão achou outra impressão digital: as ações param até o dono confiar de novo. Só vale para a configuração
 * que observou a divergência (`observed`: a revisão da identidade SSH do alvo, que sobe a cada troca de host, porta ou impressão — mesmo voltando a valores antigos — e não muda com nome ou pastas): um job preso a um destino
 * antigo falha sozinho, sem marcar o servidor já salvo com outro destino e outra identidade.
 */
export async function recordHostKeyMismatch(id: string, fingerprint: string, observed: { identityRevision: number; expected: string | null }): Promise<void> {
    const doc = await EnvironmentServer.findById(id).lean<IEnvironmentServer>()
    if (!doc || doc.hostKeyMismatch?.fingerprint === fingerprint) return
    const written = await EnvironmentServer.updateOne({ _id: id, identityRevision: observed.identityRevision === 0 ? { $in: [0, null] } : observed.identityRevision, hostFingerprint: observed.expected }, { $set: { hostKeyMismatch: { fingerprint, detectedAt: new Date() } } })
    if (written.matchedCount === 0) return
    ;(await serverLog()).warn({ id, host: doc.host }, "[environments] A impressão digital do servidor mudou: ações paradas até confiar de novo")
    forgetServer(id)
    await publishServer(id, "updated", doc.kind === "opex")
}

// --- Executor do Servidor do Opex -----------------------------------------------------------------------------

const TARGET_TTL_MS = 5_000
let cachedTarget: { at: number; target: SshTarget } | null = null
/** Alvos dos outros servidores (OPE-242), por id. */
const cachedTargets = new Map<string, { at: number; target: SshTarget }>()
const runners = new Map<string, HostRunner>()

/** Esquece o alvo em cache (e, por padrão, a conexão) de um servidor salvo, removido ou com a identidade mudada. */
export function forgetServer(id: string, options: { keepConnection?: boolean } = {}): void {
    if (cachedTarget?.target.id === id) cachedTarget = null
    cachedTargets.delete(id)
    if (!options.keepConnection) invalidateSshConnection(id)
}

export function readinessError(doc: IEnvironmentServer): DomainError | null {
    const { readiness, reason } = readinessOf(doc)
    if (readiness === "ready") return null
    const code = readiness === "untrusted" ? "ENV_SERVER_UNTRUSTED" : readiness === "host-key-mismatch" ? "ENV_SERVER_HOST_KEY_MISMATCH" : "ENV_SERVER_NOT_READY"
    return new DomainError(409, reason ?? "O servidor não está pronto", code)
}

function targetOf(doc: IEnvironmentServer): SshTarget {
    const id = String(doc._id)
    const base = { host: doc.host!, port: doc.port, username: doc.username! }
    const creds: SshCredentials = doc.authKind === "password" ? { ...base, auth: "password", password: decrypt(doc.password) } : { ...base, auth: "key", privateKey: decrypt(doc.privateKey), passphrase: decrypt(doc.passphrase) }
    return { id, version: iso(doc.updatedAt), creds, fingerprint: doc.hostFingerprint!, onMismatch: (fingerprint) => recordHostKeyMismatch(id, fingerprint, { identityRevision: identityRevisionOf(doc), expected: doc.hostFingerprint }) }
}

/**
 * Destino de um alvo (`usuário@host:porta` e a impressão digital confiada): o que um deploy grava para só ser retomado na
 * mesma máquina (o mesmo endereço apontando para outra máquina, com outra chave confiada, não é o mesmo destino).
 */
export const targetDestination = (target: Pick<SshTarget, "creds" | "fingerprint">) => `${target.creds.username}@${target.creds.host}:${target.creds.port} (${target.fingerprint})`

/**
 * Executor preso ao Servidor do Opex como está agora (usado por um deploy inteiro): todos os passos, inclusive os
 * destacados, vão a este destino mesmo que o servidor seja salvo com outro no meio do deploy.
 */
export async function pinnedOpexRunner(): Promise<{ run: HostRunner; destination: string; target: SshTarget }> {
    const target = await loadOpexTarget()
    return { run: createSshRunner(async () => target), destination: targetDestination(target), target }
}

/** Alvo SSH do Servidor do Opex (recusa com o motivo quando ele não está pronto). */
export async function loadOpexTarget(): Promise<SshTarget> {
    if (cachedTarget && Date.now() - cachedTarget.at < TARGET_TTL_MS) return cachedTarget.target
    const doc = await loadOpexServerDoc()
    const problem = readinessError(doc)
    if (problem) throw problem
    const target = targetOf(doc)
    cachedTarget = { at: Date.now(), target }
    return target
}

/** Alvo SSH de um servidor pelo id (recusa com o motivo quando ele não está pronto; OPE-242). */
export async function loadServerTarget(id: string): Promise<SshTarget> {
    const cached = cachedTargets.get(id)
    if (cached && Date.now() - cached.at < TARGET_TTL_MS) return cached.target
    const doc = await loadServerDoc(id)
    const problem = readinessError(doc)
    if (problem) throw problem
    const target = targetOf(doc)
    cachedTargets.set(id, { at: Date.now(), target })
    return target
}

/** Executor SSH de um servidor (um por servidor, conexões reaproveitadas; OPE-242). */
export function serverRunner(id: string): HostRunner {
    let run = runners.get(id)
    if (!run) {
        run = createSshRunner(() => loadServerTarget(id))
        runners.set(id, run)
    }
    return run
}

/** Executor preso ao destino atual de um servidor (um deploy inteiro, inclusive a retomada). */
export async function pinnedServerRunner(id: string): Promise<{ run: HostRunner; destination: string; target: SshTarget }> {
    const target = await loadServerTarget(id)
    return { run: createSshRunner(async () => target), destination: targetDestination(target), target }
}

/** Teto da saída de `run_server_command` devolvida ao agente. */
export const SERVER_COMMAND_OUTPUT_MAX = 20_000

/**
 * Comando num servidor para os agentes (OPE-242, `run_server_command`): roda pelo executor SSH do Opex (o agente nunca
 * recebe a senha nem a chave), sem ANSI, cortado no fim e com a senha e a passphrase do servidor trocadas por
 * `[valor oculto]` se aparecerem. A auditoria registra o servidor, o código, a duração e o começo do comando; nunca a saída.
 */
export async function runServerCommand(ref: string, command: string, timeoutSeconds: number, actorId: string): Promise<{ servidor: string; codigo: number | null; duracaoMs: number; saida: string; cortada: boolean }> {
    const doc = await resolveServerRef(ref)
    const problem = readinessError(doc)
    if (problem) throw problem
    const id = String(doc._id)
    const run = doc.kind === "opex" ? opexServerRunner : serverRunner(id)
    const startedAt = Date.now()
    const result = await run(command, Math.max(1, Math.min(600, timeoutSeconds)) * 1000, { redactedAs: `run_server_command (${command.length} caracteres)` })
    const duracaoMs = Date.now() - startedAt
    const secrets = [decrypt(doc.password), decrypt(doc.passphrase)].filter((value): value is string => Boolean(value && value.length >= 3))
    let output = result.output.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    for (const secret of secrets) output = output.split(secret).join("[valor oculto]")
    const cortada = output.length > SERVER_COMMAND_OUTPUT_MAX || Boolean(result.truncated)
    if (output.length > SERVER_COMMAND_OUTPUT_MAX) output = output.slice(-SERVER_COMMAND_OUTPUT_MAX)
    await recordAudit({ userId: actorId, entidade: ENVIRONMENT_SERVERS_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.ATUALIZAR, depois: { acao: "comando", servidor: doc.name, codigo: result.exitCode, duracaoMs, comando: command.slice(0, 200) } })
    return { servidor: doc.name, codigo: result.exitCode, duracaoMs, saida: output, cortada }
}

/** Todos os servidores (o do Opex primeiro), para a lista dos ambientes. */
export async function loadServerDocs(): Promise<IEnvironmentServer[]> {
    const opex = await loadOpexServerDoc()
    const others = await EnvironmentServer.find({ kind: { $ne: "opex" } }).lean<IEnvironmentServer[]>()
    return [opex, ...others.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))]
}

/**
 * Servidor pela referência das ferramentas do agente (OPE-242): id, nome (sem diferenciar maiúsculas e acentos) ou
 * `opex` (o Servidor do Opex).
 */
export async function resolveServerRef(ref: string): Promise<IEnvironmentServer> {
    const value = ref.trim()
    if (!value || value.toLowerCase() === "opex") return loadOpexServerDoc()
    if (isValidObjectId(value)) {
        await environmentsDb()
        const byId = await EnvironmentServer.findById(value).lean<IEnvironmentServer>()
        if (byId) return byId
    }
    const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()
    const docs = await loadServerDocs()
    const found = docs.filter((doc) => fold(doc.name) === fold(value))
    if (found.length === 1) return found[0]!
    if (found.length > 1) throw new DomainError(409, `Há mais de um servidor chamado "${value}": use o id (get_environments_settings)`, "ENV_SERVER_AMBIGUOUS")
    throw new DomainError(404, `Servidor "${value}" não encontrado (use o id, o nome ou "opex"; veja get_environments_settings)`, "ENV_SERVER_NOT_FOUND")
}

/** Prontidão do Servidor do Opex para a lista e as ações dos ambientes. */
export async function opexServerStatus(): Promise<{ id: string; available: boolean; reason: string | null; settings: EnvironmentsSettings }> {
    const doc = await loadOpexServerDoc()
    const { readiness, reason } = readinessOf(doc)
    return { id: String(doc._id), available: readiness === "ready", reason, settings: settingsOfServer(doc) }
}

/** Comandos determinísticos dos ambientes no Servidor do Opex, por SSH direto. */
export const opexServerRunner: HostRunner = createSshRunner(loadOpexTarget)
