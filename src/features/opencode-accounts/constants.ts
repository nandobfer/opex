/** Constantes das contas dos providers do OpenCode (módulo puro). */

/** Evento em `private-app` quando as contas de um provider mudam. Payload: `{ integrationId }`. */
export const OPENCODE_ACCOUNTS_UPDATED_EVENT = "opencode-accounts-updated"

export const OPENCODE_ACCOUNTS_AUDIT_ENTITY = "ContaOpenCode"

/** Intervalo de consulta do status de um login em andamento (OAuth automático ou comando). */
export const OPENCODE_LOGIN_POLL_MS = 1500

export const OPENCODE_ACCOUNT_LABEL_MAX = 120

/** RPC do plugin `opencode-multiaccount` (≥ 0.3.0): ordem, contas em uso e cooldowns da rotação. */
export const MULTIACCOUNT_RPC_ID = "nandobfer.opencode-multiaccount"
export const MULTIACCOUNT_RPC_METHODS = { state: "state", setOrder: "setOrder", setSelected: "setSelected" } as const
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

/** "Renovar imediatamente" na importação (OPE-237): a conta é gravada com o token de acesso vencido. */
export const OPENCODE_RENEW_HINT =
    "O token é gravado como vencido e o OpenCode o renova com o refresh token na primeira chamada desta conta. Use um arquivo recém-exportado: refresh tokens antigos podem ter sido trocados."
export const OPENCODE_RENEW_UNAVAILABLE_HINT = "Sem refresh token: o OpenCode não consegue renovar esta conta"
