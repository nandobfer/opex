"use client"

import { useRef } from "react"
import Link from "next/link"
import { AnimatePresence, motion } from "framer-motion"
import { Settings2, WifiOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ErrorState } from "@/components/feedback/ErrorState"
import { ReplyTargetProvider } from "@/components/agent-reply/ReplyTargetProvider"
import { apiErrorMessage } from "@/lib/api"
import { useOpexView } from "../../hooks/useOpexSettings"
import { useOpexScope, OWNER_OPEX_SETTINGS_HREF } from "../OpexScopeProvider"
import { useDecideOpexAction, useInterruptOpex, useOpexSession, useSendOpexMessage } from "../../hooks/useOpexSessions"
import { useOpexStream } from "../../hooks/useOpexStream"
import { returnToComposer } from "../../hooks/useComposerDraft"
import { buildChatItems } from "../../chat-items"
import { DEFAULT_OPEX_AGENT_SETTINGS } from "../../schemas"
import { useOpexUploads } from "../../hooks/useOpexUploads"
import { OpexComposer, type OpexComposerAttachments, type OpexComposerHandle } from "./OpexComposer"
import { OpexDropZone } from "./OpexDropZone"
import { OpexEmptyChat } from "./OpexEmptyChat"
import { OpexMessageList } from "./OpexMessageList"
import { OpexSessionWatches } from "./OpexSessionWatches"

export const OPEX_SETTINGS_HREF = OWNER_OPEX_SETTINGS_HREF

/** Agente sem configuração ativa: explica e (no app do dono) leva à aba de configuração. */
export function OpexUnavailable({ reason }: { reason: string }) {
    const { settingsHref, agent } = useOpexScope()
    return (
        <div className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
            <Settings2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1 space-y-1.5">
                <p>{reason}</p>
                {settingsHref && (
                    <Button asChild size="sm" variant="outline" className="h-7">
                        <Link href={settingsHref}>Configurar o {agent.label}</Link>
                    </Button>
                )}
            </div>
        </div>
    )
}

/** Sessão aberta: mensagens gravadas + resposta ao vivo + campo de mensagem. */
export function OpexChat({ sessionId, initialText }: { sessionId: string; initialText?: string }) {
    const { agent, tabsKey } = useOpexScope()
    const view = useOpexView()
    const query = useOpexSession(sessionId)
    const stream = useOpexStream(sessionId)
    const interrupt = useInterruptOpex(sessionId)
    const decide = useDecideOpexAction(sessionId)
    const composerRef = useRef<OpexComposerHandle>(null)
    // Envio que falhou: o texto volta para o campo (os anexos continuam na fila) ou, com o chat fechado, para o rascunho.
    const uploads = useOpexUploads(sessionId)
    const send = useSendOpexMessage(sessionId, {
        // A fila de anexos fica acima do chat: os enviados saem dela mesmo com ele fechado.
        onSent: ({ files = [] }) => {
            const sent = new Set(files.map((file) => file.id))
            uploads.clearSent(uploads.ready.flatMap((item) => (item.uploaded && sent.has(item.uploaded.id) ? [item.localId] : [])))
        },
        onFailed: (text) => (composerRef.current ? composerRef.current.restoreText(text) : returnToComposer(tabsKey, sessionId, text)),
    })
    const limits = view.data?.files ?? DEFAULT_OPEX_AGENT_SETTINGS.files

    const availability = view.data?.availability
    const disabledReason = availability && !availability.available ? (availability.reason ?? `O ${agent.label} não está disponível`) : null
    const running = stream.live !== null || (stream.status ?? query.data?.session.status) === "running" || send.isPending

    if (query.isLoading) {
        return (
            <div className="flex flex-1 flex-col gap-3 p-4" aria-busy>
                <Skeleton className="ml-auto h-10 w-2/3 rounded-2xl" />
                <Skeleton className="h-24 w-5/6" />
                <Skeleton className="ml-auto h-8 w-1/2 rounded-2xl" />
            </div>
        )
    }
    if (query.isError || !query.data) {
        return <ErrorState title="Não foi possível abrir a sessão" description={apiErrorMessage(query.error, "Verifique a conexão e tente novamente.")} onRetry={() => void query.refetch()} />
    }

    const items = buildChatItems(query.data.messages, stream.live, stream.settled)
    const onSend = (text: string) => {
        send.mutate({ text, files: uploads.ready.map((item) => item.uploaded!), turnId: stream.live?.id ?? null })
    }
    const attachments: OpexComposerAttachments = {
        items: uploads.items,
        onFiles: (files) => uploads.enqueue(sessionId, files, limits),
        onRetry: uploads.retry,
        onRemove: uploads.remove,
        enabled: agent.attachments,
    }

    return (
        // Cada linha das respostas tem "Citar no campo de resposta" (insere `> linha` no campo do chat).
        <ReplyTargetProvider>
        <OpexDropZone onFiles={attachments.onFiles} disabled={Boolean(disabledReason) || !agent.attachments}>
            <AnimatePresence initial={false}>
                {!stream.connected && stream.status !== null && (
                    <motion.p key="offline" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="flex items-center justify-center gap-1.5 overflow-hidden bg-muted/60 text-[11px] text-muted-foreground" role="status">
                        <WifiOff className="h-3 w-3" aria-hidden /> Reconectando à resposta ao vivo…
                    </motion.p>
                )}
            </AnimatePresence>
            {disabledReason && <OpexUnavailable reason={disabledReason} />}
            {items.length === 0 ? (
                <OpexEmptyChat onPick={onSend} disabled={Boolean(disabledReason) || running} />
            ) : (
                <OpexMessageList
                    items={items}
                    busy={running}
                    deciding={decide.isPending}
                    onDecide={(actionId, decision, choice) => decide.mutate({ actionId, decision, ...(choice ? { choice } : {}) })}
                    onRetry={(text) => send.mutate({ text })}
                />
            )}
            {agent.watches && <OpexSessionWatches sessionId={sessionId} />}
            <OpexComposer
                ref={composerRef}
                onSend={onSend}
                attachments={attachments}
                onStop={() => interrupt.mutate()}
                running={running}
                sending={send.isPending}
                stopping={interrupt.isPending}
                disabledReason={disabledReason}
                initialText={initialText}
                draftId={sessionId}
            />
        </OpexDropZone>
        </ReplyTargetProvider>
    )
}
