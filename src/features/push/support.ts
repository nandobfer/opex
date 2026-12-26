/** O que este dispositivo permite (OPE-286). Regra pura: o ambiente chega pronto de `readPushEnvironment`. */

export type PushSupport = "ready" | "blocked" | "insecure" | "ios-install" | "unsupported" | "development"
export type PushDeviceState = Exclude<PushSupport, "ready"> | "active" | "inactive"

export interface PushEnvironment {
    production: boolean
    secureContext: boolean
    /** Service worker, Push API e Notification disponíveis. */
    apis: boolean
    ios: boolean
    /** App aberto pela tela inicial. */
    standalone: boolean
    permission: NotificationPermission
}

export function pushSupport(environment: PushEnvironment): PushSupport {
    if (!environment.secureContext) return "insecure"
    // No iPhone e no iPad o Web Push só existe no app adicionado à tela inicial.
    if (environment.ios && !environment.standalone) return "ios-install"
    if (!environment.apis) return "unsupported"
    if (!environment.production) return "development"
    return environment.permission === "denied" ? "blocked" : "ready"
}

export function readPushEnvironment(): PushEnvironment {
    const apis = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
    return {
        production: process.env.NODE_ENV === "production",
        secureContext: window.isSecureContext,
        apis,
        ios: /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1),
        standalone: window.matchMedia?.("(display-mode: standalone)").matches === true || (navigator as { standalone?: boolean }).standalone === true,
        permission: apis ? Notification.permission : "default",
    }
}

export const PUSH_STATE_TEXT: Record<PushDeviceState, { label: string; hint: string }> = {
    active: { label: "Ativada", hint: "Este dispositivo recebe um aviso quando uma mesa de trabalho passa a esperar por você, mesmo com o Opex fechado." },
    inactive: { label: "Desativada", hint: "Ative para receber um aviso neste dispositivo quando uma mesa de trabalho passar a esperar por você." },
    blocked: { label: "Bloqueada no navegador", hint: "As notificações do Opex estão bloqueadas. Libere nas permissões deste site no navegador e volte a esta tela." },
    insecure: { label: "Sem suporte", hint: "O navegador só entrega notificações em endereço seguro. Abra o Opex pelo endereço com HTTPS." },
    "ios-install": { label: "Sem suporte", hint: "No iPhone e no iPad, adicione o Opex à Tela de Início (Compartilhar › Adicionar à Tela de Início) e ative por lá." },
    unsupported: { label: "Sem suporte", hint: "Este navegador não recebe notificações com o app fechado. Use uma versão atual do Chrome, Edge, Firefox ou Safari." },
    development: { label: "Sem suporte", hint: "As notificações só funcionam no Opex publicado: o ambiente de desenvolvimento não usa o service worker." },
}
