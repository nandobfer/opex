/** Notificações do navegador (OPE-286). Módulo puro: servidor, navegador e service worker. */

export const PUSH_SETTINGS_PATH = "/configuracoes/notificacoes"
export const PUSH_AUDIT_DEVICE = "push_subscription"

/** Mensagens entre o service worker e as janelas do Opex. */
export const PUSH_MESSAGE_VIEWING = "opex:push-viewing"
export const PUSH_MESSAGE_NAVIGATE = "opex:push-navigate"

/** Conteúdo entregue ao service worker; `url` é um caminho do app, sem o subcaminho público. */
export interface PushPayload {
    kind: "workbench" | "test"
    title: string
    body: string
    url: string
    /** Avisos com a mesma marca se substituem no dispositivo. */
    tag: string
    workbenchId?: string
    /** Identidade do pedido avisado. */
    key?: string
}
