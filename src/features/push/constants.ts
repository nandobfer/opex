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
    /** Identidade dos pedidos avisados. */
    keys?: string[]
    /** O navegador cancela a inscrição de quem recebe push sem mostrar nada: aqui o aviso sempre aparece. */
    mustShow?: boolean
}

/** Safari (iPhone, iPad e Mac): um push recebido precisa ser mostrado. Reconhecido pelo serviço de entrega da Apple. */
export const needsVisiblePush = (endpoint: string): boolean => new URL(endpoint).hostname.endsWith(".push.apple.com")

/** Intervalo com que a janela em foco confirma a mesa na tela e por quanto tempo a confirmação vale. */
export const PUSH_VIEWING_BEAT_MS = 15_000
export const PUSH_VIEWING_TTL_MS = 40_000

/**
 * Estado das notificações no dispositivo, lido pelas janelas e pelo service worker: a escolha do dono (`on`/`off`) e o último
 * pedido mostrado por mesa. Fora do prefixo dos caches do PWA, que são apagados a cada versão.
 */
export const PUSH_STATE_CACHE = "push-state-v1"
export const PUSH_STATE_PATH = "/__push-state/"
/** Trava (Web Locks) de quem cria, registra ou remove a inscrição. */
export const PUSH_LOCK = "opex-push-subscription"
/** Trava curta de quem altera a escolha gravada; nunca é mantida durante uma requisição. */
export const PUSH_CHOICE_LOCK = "opex-push-choice"
