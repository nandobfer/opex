import { flaggedSections, formStatus, type FormStatus } from "@/components/form-page/form-status"
import { DEFAULT_ENVIRONMENTS_SETTINGS } from "./schemas"
import { serverTargetKey, type EnvironmentServerInput } from "./server-schemas"
import type { EnvironmentServerDto } from "./types"

/** Regras puras da página Novo/Editar servidor (OPE-241): seções, alterações, erros e os valores iniciais. */

export const SERVER_FORM_SECTIONS = ["identificacao", "conexao", "autenticacao", "pastas"] as const
export type ServerFormSection = (typeof SERVER_FORM_SECTIONS)[number]
/** Seções do índice: as do formulário e, no Servidor do Opex, o builder. */
export type ServerEditorSection = ServerFormSection | "builder"

export const SERVER_SECTION_LABELS: Record<ServerEditorSection, string> = {
    identificacao: "Identificação",
    conexao: "Conexão",
    autenticacao: "Autenticação",
    pastas: "Pastas e registry",
    builder: "Builder do servidor",
}

const FIELD_SECTION: Record<keyof EnvironmentServerInput, ServerFormSection> = {
    name: "identificacao",
    host: "conexao",
    port: "conexao",
    username: "conexao",
    hostFingerprint: "conexao",
    hostFingerprintTarget: "conexao",
    authKind: "autenticacao",
    password: "autenticacao",
    privateKey: "autenticacao",
    privateKeyFileName: "autenticacao",
    passphrase: "autenticacao",
    settings: "pastas",
    // Controle de versão (nunca marcado como alteração).
    expectedUpdatedAt: "identificacao",
}

export const serverSectionAnchor = (section: ServerEditorSection) => `servidor-${section}`

export const serverDirtySections = (dirtyFields: unknown): ServerFormSection[] => flaggedSections(dirtyFields, FIELD_SECTION, SERVER_FORM_SECTIONS)
export const serverErrorSections = (errors: unknown): ServerFormSection[] => flaggedSections(errors, FIELD_SECTION, SERVER_FORM_SECTIONS)

export type ServerEditorStatus = FormStatus<ServerFormSection>

export function serverEditorStatus(input: { dirty: ServerFormSection[]; errors: ServerFormSection[]; creating: boolean }): ServerEditorStatus {
    return formStatus({ ...input, labels: SERVER_SECTION_LABELS, creatingText: "Servidor ainda não criado" })
}

/** Valores do formulário: os segredos começam vazios (vazio mantém o salvo). */
export function serverFormValues(server: EnvironmentServerDto | null): EnvironmentServerInput {
    return {
        name: server?.name ?? "",
        host: server?.host ?? "",
        port: server?.port ?? 22,
        username: server?.username ?? "",
        authKind: server?.authKind ?? "key",
        password: "",
        privateKey: "",
        privateKeyFileName: null,
        passphrase: "",
        hostFingerprint: server?.hostFingerprint ?? null,
        hostFingerprintTarget: server?.hostFingerprint ? serverTargetKey(server.host, server.port) : null,
        settings: server?.settings ?? DEFAULT_ENVIRONMENTS_SETTINGS,
        expectedUpdatedAt: server?.updatedAt ?? null,
    }
}
