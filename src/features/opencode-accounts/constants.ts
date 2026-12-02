/** Constantes das contas dos providers do OpenCode (módulo puro). */

/** Evento em `private-app` quando as contas de um provider mudam. Payload: `{ integrationId }`. */
export const OPENCODE_ACCOUNTS_UPDATED_EVENT = "opencode-accounts-updated"

export const OPENCODE_ACCOUNTS_AUDIT_ENTITY = "ContaOpenCode"

/** Intervalo de consulta do status de um login em andamento (OAuth automático ou comando). */
export const OPENCODE_LOGIN_POLL_MS = 1500

export const OPENCODE_ACCOUNT_LABEL_MAX = 120

/** RPC do plugin `opencode-multiaccount` (≥ 0.3.0): ordem, contas em uso e cooldowns da rotação. */
export const MULTIACCOUNT_RPC_ID = "nandobfer.opencode-multiaccount"
export const MULTIACCOUNT_RPC_METHODS = { state: "state", setOrder: "setOrder", setSelected: "setSelected", refresh: "refresh" } as const
export const MULTIACCOUNT_RPC_TIMEOUT_MS = 8_000
export const MULTIACCOUNT_MIN_VERSION = "0.3.0"


/** Aviso quando o plugin não está ativo ou não tem o RPC da rotação. */
export const ROTATION_UNAVAILABLE_MESSAGE = `A rotação de contas precisa do plugin opencode-multiaccount ativo no OpenCode (versão ${MULTIACCOUNT_MIN_VERSION} ou mais nova). Sem ele, vale só a conta ativa.`

export const OPENCODE_METHOD_KIND_LABELS = {
    key: "Chave de API",
    oauth: "Login (OAuth)",
    command: "Comando",
    external: "Externa",
} as const

/** Selos das contas na importação (OPE-237). */
export const OPENCODE_IMPORT_STATUS_LABELS = {
    new: "Nova",
    update: "Atualiza",
    unchanged: "Sem alteração",
    unknown_provider: "Provider desconhecido",
    duplicate: "Repetida",
    id_conflict: "Id em uso",
} as const

/** "Renovar" na importação (OPE-237): o token é renovado na hora, pelo RPC `refresh` do opencode-multiaccount. */
export const OPENCODE_RENEW_HINT =
    "Renova o token na importação, com o refresh token do arquivo. Use um arquivo recém-exportado: refresh tokens antigos podem ter sido trocados pelo provider."
/** Plugin opencode-multiaccount sem o RPC `refresh`: a conta fica vencida e o OpenCode renova no primeiro uso. */
export const OPENCODE_RENEW_DEFERRED_MESSAGE =
    "Plugin opencode-multiaccount 0.4.0 ou mais novo é necessário para renovar na hora; o OpenCode renova na primeira chamada desta conta."
/** Motivos (pt-BR) dos erros declarados do RPC `refresh`. */
export const OPENCODE_RENEW_FAILURE_REASONS: Record<string, string> = {
    not_renewable: "o provider não devolveu um token novo (refresh token ausente ou não aceito)",
    refresh_failed: "o provider recusou o refresh token",
    not_oauth: "a conta não é OAuth",
    unknown_credential: "a conta não foi encontrada no OpenCode",
}
export const OPENCODE_RENEW_UNAVAILABLE_HINT = "Sem refresh token: o OpenCode não consegue renovar esta conta"
