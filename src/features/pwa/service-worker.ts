import { PUSH_LOCK, PUSH_MESSAGE_NAVIGATE, PUSH_MESSAGE_VIEWING, PUSH_STATE_CACHE, PUSH_STATE_PATH, type PushPayload } from "@/features/push/constants"
import { PWA_CACHE_PREFIX, PWA_OFFLINE_PATH } from "./constants"

/**
 * Service worker do PWA (OPE-196). A lógica fica em `opexServiceWorker`, uma função **autocontida**
 * (sem imports nem referências de fora do próprio corpo): a rota `src/app/sw.js/route.ts` a converte
 * em texto (`buildServiceWorkerScript`) e a chama com a configuração em JSON. Assim o mesmo código roda
 * no navegador e nos testes, com um `self` simulado.
 *
 * Regras:
 * - **instalação**: guarda a página offline e os arquivos de `/_next/static` que ela referencia (CSS,
 *   JS e fontes), mais os itens de `precache`; depois `skipWaiting()`;
 * - **ativação**: apaga os caches do Opex de outras versões e assume as abas (`clients.claim()`);
 * - **navegação**: sempre pela rede, sem guardar a resposta; só quando o `fetch` falha (sem rede)
 *   devolve a página offline. Resposta HTTP de erro passa direto;
 * - **`/_next/static`** (arquivos versionados) e os itens de `precache`: cache primeiro;
 * - todo o resto (`/api/*`, sessão, Pusher, outra origem, métodos que não são `GET`) não é
 *   interceptado: nada de dado do app vai para o cache;
 * - **`push`** (OPE-286): mostra o aviso, exceto se a janela em foco já exibe a mesa avisada ou se o pedido já foi mostrado.
 *   Com `mustShow` (Safari) sempre mostra (o servidor não repete o envio). O clique foca uma
 *   janela do Opex e pede a navegação a ela (sem recarregar); sem janela, abre uma. As janelas do portal ficam de fora;
 * - **`pushsubscriptionchange`**: refaz a inscrição e a registra no servidor, se o dono não tiver desativado.
 */

export interface ServiceWorkerConfig {
    /** Versão do build: muda a cada deploy, o que troca o SW e o nome do cache. */
    version: string
    /** Subcaminho público (`BASE_PATH`), `""` na raiz. */
    basePath: string
    cachePrefix: string
    offlinePath: string
    /** Caminhos (sem `basePath`) guardados na instalação e servidos do cache. */
    precache: string[]
    /** Ícone das notificações (sem `basePath`). */
    notificationIcon: string
    /** Tipos das mensagens trocadas com as janelas. */
    messages: { viewing: string; navigate: string }
    /** Estado das notificações dividido com as janelas (`src/features/push/device-state.ts`). */
    push: { cache: string; path: string; lock: string }
}

export interface ServiceWorkerEvent {
    waitUntil(promise: Promise<unknown>): void
}

export interface ServiceWorkerFetchEvent extends ServiceWorkerEvent {
    request: Request
    respondWith(response: Response | Promise<Response>): void
}

export interface ServiceWorkerWindow {
    url: string
    focused: boolean
    postMessage(message: unknown, transfer: Transferable[]): void
    focus(): Promise<ServiceWorkerWindow>
    navigate(url: string): Promise<ServiceWorkerWindow | null>
}

export interface ServiceWorkerPushEvent extends ServiceWorkerEvent {
    data: { json(): unknown } | null
}

export interface ServiceWorkerNotificationEvent extends ServiceWorkerEvent {
    notification: { data: unknown; close(): void }
}

export interface ServiceWorkerSubscriptionEvent extends ServiceWorkerEvent {
    oldSubscription?: PushSubscription | null
    newSubscription?: PushSubscription | null
}

/** Parte do `ServiceWorkerGlobalScope` usada pelo Opex (o `self` do worker). */
export interface ServiceWorkerScope {
    location: { origin: string }
    navigator: { locks: Pick<LockManager, "request"> }
    caches: CacheStorage
    clients: {
        claim(): Promise<void>
        matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<readonly ServiceWorkerWindow[]>
        openWindow(url: string): Promise<ServiceWorkerWindow | null>
    }
    registration: {
        showNotification(title: string, options: NotificationOptions & { renotify?: boolean }): Promise<void>
        pushManager: PushManager
    }
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
    skipWaiting(): Promise<void>
    addEventListener(type: "install" | "activate", listener: (event: ServiceWorkerEvent) => void): void
    addEventListener(type: "fetch", listener: (event: ServiceWorkerFetchEvent) => void): void
    addEventListener(type: "push", listener: (event: ServiceWorkerPushEvent) => void): void
    addEventListener(type: "notificationclick", listener: (event: ServiceWorkerNotificationEvent) => void): void
    addEventListener(type: "pushsubscriptionchange", listener: (event: ServiceWorkerSubscriptionEvent) => void): void
}

export function opexServiceWorker(sw: ServiceWorkerScope, config: ServiceWorkerConfig): void {
    const cacheName = config.cachePrefix + config.version
    const offlineUrl = config.basePath + config.offlinePath
    const staticPrefix = config.basePath + "/_next/static/"
    const precached = config.precache.map((path) => config.basePath + path)

    function staticAssets(html: string): string[] {
        const found = new Set<string>()
        const pattern = /(?:href|src)="([^"]+)"/g
        let match = pattern.exec(html)
        while (match) {
            const url = match[1].replace(/&amp;/g, "&")
            if (url.startsWith(staticPrefix)) found.add(url)
            match = pattern.exec(html)
        }
        return Array.from(found)
    }

    async function store(cache: Cache, url: string): Promise<void> {
        try {
            const response = await sw.fetch(url, { cache: "reload" })
            if (response.ok) await cache.put(url, response)
        } catch {
            // Sem rede na instalação: o item fica de fora e é buscado de novo na próxima versão.
        }
    }

    async function install(): Promise<void> {
        const cache = await sw.caches.open(cacheName)
        try {
            const response = await sw.fetch(offlineUrl, { cache: "reload" })
            if (response.ok) {
                const html = await response.clone().text()
                await cache.put(offlineUrl, response)
                await Promise.all(staticAssets(html).map((url) => store(cache, url)))
            }
        } catch {
            // Sem a página offline, a navegação sem rede cai no erro padrão do navegador.
        }
        await Promise.all(precached.map((url) => store(cache, url)))
        await sw.skipWaiting()
    }

    async function activate(): Promise<void> {
        const keys = await sw.caches.keys()
        await Promise.all(keys.filter((key) => key.startsWith(config.cachePrefix) && key !== cacheName).map((key) => sw.caches.delete(key)))
        await sw.clients.claim()
    }

    async function offlineFallback(): Promise<Response> {
        const cache = await sw.caches.open(cacheName)
        const page = await cache.match(offlineUrl)
        return page || Response.error()
    }

    async function cacheFirst(request: Request): Promise<Response> {
        const cache = await sw.caches.open(cacheName)
        const hit = await cache.match(request)
        if (hit) return hit
        const response = await sw.fetch(request)
        if (response.ok) await cache.put(request, response.clone())
        return response
    }

    /** Pergunta algo a uma janela; `false` se ela não responder no prazo. */
    function ask(client: ServiceWorkerWindow, message: Record<string, unknown>, timeoutMs: number): Promise<boolean> {
        return new Promise((resolve) => {
            const channel = new MessageChannel()
            const finish = (answer: boolean) => {
                clearTimeout(timer)
                channel.port1.close()
                resolve(answer)
            }
            const timer = setTimeout(() => finish(false), timeoutMs)
            channel.port1.onmessage = (event) => finish(event.data === true)
            client.postMessage(message, [channel.port2])
        })
    }

    async function ownerWindows(): Promise<ServiceWorkerWindow[]> {
        const windows = await sw.clients.matchAll({ type: "window", includeUncontrolled: true })
        const portal = config.basePath + "/cliente"
        return windows.filter((client) => {
            const path = new URL(client.url).pathname
            return path.startsWith(config.basePath + "/") && path !== portal && !path.startsWith(portal + "/")
        })
    }

    const isViewing = (client: ServiceWorkerWindow, payload: PushPayload) => (payload.workbenchId ? ask(client, { type: config.messages.viewing, workbenchId: payload.workbenchId }, 1000) : Promise.resolve(false))

    async function pushState(name: string): Promise<string | null> {
        const saved = await (await sw.caches.open(config.push.cache)).match(config.basePath + config.push.path + name)
        return saved ? saved.text() : null
    }

    async function showPush(payload: PushPayload): Promise<void> {
        // O servidor pode reenviar pedidos já aceitos (reinício ou resposta perdida). Dos que foram no aviso anterior, podem
        // sobrar só alguns em aberto. Com `mustShow` o servidor não reenvia: aqui não daria para calar um aviso já dispensado.
        const shown = "shown/" + payload.tag
        const keys = payload.keys || []
        const known = await pushState(shown)
            .then((saved) => (saved ? (JSON.parse(saved) as string[]) : []))
            .catch(() => [] as string[])
        const repeated = keys.length > 0 && keys.every((key) => known.includes(key))
        const focused = payload.workbenchId ? (await ownerWindows()).filter((client) => client.focused) : []
        const viewing = await Promise.all(focused.map((client) => isViewing(client, payload)))
        if (payload.mustShow || (!repeated && !viewing.includes(true))) {
            await sw.registration.showNotification(payload.title, { body: payload.body, tag: payload.tag, renotify: !repeated, silent: repeated, icon: config.basePath + config.notificationIcon, lang: "pt-BR", data: payload })
        }
        if (keys.length > 0 && !repeated) {
            await sw.caches
                .open(config.push.cache)
                .then((cache) => cache.put(config.basePath + config.push.path + shown, new Response(JSON.stringify(keys))))
                .catch(() => undefined)
        }
    }

    async function openPush(payload: PushPayload): Promise<void> {
        const url = config.basePath + payload.url
        const windows = await ownerWindows()
        const viewing = await Promise.all(windows.map((client) => isViewing(client, payload)))
        const already = viewing.indexOf(true)
        const target = already >= 0 ? windows[already] : windows.find((client) => client.focused) || windows[0]
        if (!target) {
            await sw.clients.openWindow(url)
            return
        }
        try {
            await target.focus()
            if (already >= 0) return
            // A janela navega por dentro do app; a que não responde (login, offline) é levada pelo navegador.
            if (!(await ask(target, { type: config.messages.navigate, url: payload.url }, 2000))) await target.navigate(url)
        } catch {
            await sw.clients.openWindow(url)
        }
    }

    async function renewSubscription(event: ServiceWorkerSubscriptionEvent): Promise<void> {
        const previous = event.oldSubscription
        let key: BufferSource | string | null | undefined = previous && previous.options.applicationServerKey
        if (!event.newSubscription && !key) {
            const response = await sw.fetch(config.basePath + "/api/push")
            if (!response.ok) return
            key = ((await response.json()) as { data: { publicKey: string } }).data.publicKey
        }
        await sw.navigator.locks.request(config.push.lock + config.basePath, async () => {
            // Desativado pelo dono enquanto isto esperava: não cria nem registra nada.
            const choice = await pushState("choice")
            if (choice && (JSON.parse(choice) as { intent: string }).intent === "off") return
            const current = event.newSubscription || (await sw.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
            await sw.fetch(config.basePath + "/api/push/subscriptions", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ subscription: current.toJSON(), replaces: previous ? previous.endpoint : null }),
                signal: AbortSignal.timeout(10_000),
            })
        })
    }

    sw.addEventListener("push", (event) => {
        if (event.data) event.waitUntil(showPush(event.data.json() as PushPayload))
    })
    sw.addEventListener("notificationclick", (event) => {
        event.notification.close()
        event.waitUntil(openPush(event.notification.data as PushPayload))
    })
    // Falha aqui (sem rede ou sem sessão): o app refaz a inscrição quando abrir.
    sw.addEventListener("pushsubscriptionchange", (event) => event.waitUntil(renewSubscription(event).catch(() => undefined)))
    sw.addEventListener("install", (event) => event.waitUntil(install()))
    sw.addEventListener("activate", (event) => event.waitUntil(activate()))
    sw.addEventListener("fetch", (event) => {
        const request = event.request
        if (request.method !== "GET") return
        const url = new URL(request.url)
        if (url.origin !== sw.location.origin) return
        if (request.mode === "navigate") {
            event.respondWith(sw.fetch(request).catch(offlineFallback))
            return
        }
        if (url.pathname.startsWith(staticPrefix) || precached.includes(url.pathname)) event.respondWith(cacheFirst(request))
    })
}

/** Configuração do SW para o build atual. */
export function serviceWorkerConfig(version: string, basePath: string): ServiceWorkerConfig {
    return { version, basePath, cachePrefix: PWA_CACHE_PREFIX, offlinePath: PWA_OFFLINE_PATH, precache: ["/opex-mark.png"], notificationIcon: "/pwa/icon-192.png", messages: { viewing: PUSH_MESSAGE_VIEWING, navigate: PUSH_MESSAGE_NAVIGATE }, push: { cache: PUSH_STATE_CACHE, path: PUSH_STATE_PATH, lock: PUSH_LOCK } }
}

/** Texto do script do service worker: a função autocontida chamada com a configuração em JSON. */
export function buildServiceWorkerScript(config: ServiceWorkerConfig): string {
    return `/* Opex service worker ${config.version} */\n(${opexServiceWorker.toString()})(self, ${JSON.stringify(config)});\n`
}
