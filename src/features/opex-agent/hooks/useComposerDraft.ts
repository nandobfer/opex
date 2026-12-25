"use client"

import { useCallback, useEffect, useState } from "react"
import { z } from "zod"
import { readPersistentState, usePersistentState, writePersistentState } from "@/hooks/usePersistentState"
import { useOpexScope } from "../components/OpexScopeProvider"
import { OPEX_MESSAGE_MAX } from "../constants"
import type { OpexSessionDto } from "../types"
import { OPEX_DRAFT_TAB } from "./useOpexTabs"

/**
 * Rascunho do campo de mensagem por aba (id da sessão ou a "Nova sessão"), guardado no navegador
 * (OPE-195): fechar o popover desmonta o chat, e reabrir devolve o texto que estava no campo. A chave
 * deriva das abas do escopo (agente + cliente + usuário). Some no envio e quando a sessão some da lista.
 */

const draftsSchema = z.record(z.string().max(40), z.string().max(OPEX_MESSAGE_MAX))
export type ComposerDrafts = z.infer<typeof draftsSchema>

const EMPTY: ComposerDrafts = {}

/** Envios que falharam e não couberam no campo junto do que foi digitado depois (por aba, na ordem). */
const returnedSchema = z.record(z.string().max(40), z.array(z.string().max(OPEX_MESSAGE_MAX)))
type ReturnedDrafts = z.infer<typeof returnedSchema>
const NONE_RETURNED: ReturnedDrafts = {}
const NO_TEXTS: string[] = []

export const composerDraftsKey = (tabsKey: string) => `${tabsKey}:composer-drafts:v1`
export const returnedDraftsKey = (tabsKey: string) => `${tabsKey}:composer-returned:v1`

/** Grava o texto da aba; texto vazio apaga a entrada. */
export function setDraft(drafts: ComposerDrafts, id: string, text: string): ComposerDrafts {
    if (text) return drafts[id] === text ? drafts : { ...drafts, [id]: text }
    if (!(id in drafts)) return drafts
    const next = { ...drafts }
    delete next[id]
    return next
}

/** Leva o rascunho de uma aba para outra (ex.: "Nova sessão" → sessão criada ao anexar). */
export function moveDraft(drafts: ComposerDrafts, from: string, to: string): ComposerDrafts {
    const text = drafts[from]
    if (!text) return drafts
    return setDraft(setDraft(drafts, from, ""), to, text)
}

/** Texto devolvido por um envio que falhou, antes do que foi digitado depois dele; `null` = os dois não cabem no campo. */
export function joinDrafts(returned: string, current: string): string | null {
    if (!returned || current.trim() === returned.trim()) return current || returned
    const joined = current.trim() ? `${returned}\n${current}` : returned
    return joined.length <= OPEX_MESSAGE_MAX ? joined : null
}

/** Mantém a "Nova sessão" e as sessões que ainda existem. */
export function pruneDrafts<T>(drafts: Record<string, T>, sessions: readonly Pick<OpexSessionDto, "id">[]): Record<string, T> {
    const known = new Set(sessions.map((session) => session.id))
    const ids = Object.keys(drafts)
    const kept = ids.filter((id) => id === OPEX_DRAFT_TAB || known.has(id))
    if (kept.length === ids.length) return drafts
    return Object.fromEntries(kept.map((id) => [id, drafts[id]!]))
}

function update(tabsKey: string, change: (drafts: ComposerDrafts) => ComposerDrafts) {
    const key = composerDraftsKey(tabsKey)
    const current = readPersistentState(key, draftsSchema, EMPTY)
    const next = change(current)
    if (next !== current) writePersistentState(key, next)
}

export function readComposerDraft(tabsKey: string, id: string): string {
    return readPersistentState(composerDraftsKey(tabsKey), draftsSchema, EMPTY)[id] ?? ""
}

export function saveComposerDraft(tabsKey: string, id: string, text: string) {
    update(tabsKey, (drafts) => setDraft(drafts, id, text))
}

function updateReturned(tabsKey: string, change: (all: ReturnedDrafts) => ReturnedDrafts) {
    const key = returnedDraftsKey(tabsKey)
    const current = readPersistentState(key, returnedSchema, NONE_RETURNED)
    const next = change(current)
    if (next !== current) writePersistentState(key, next)
}

function setReturned(all: ReturnedDrafts, id: string, texts: string[]): ReturnedDrafts {
    const next = { ...all, [id]: texts }
    if (!texts.length) delete next[id]
    return next
}

/**
 * Envio que falhou com o chat já desmontado: o texto fica guardado à parte e volta ao campo na próxima montagem. Não vai
 * direto ao rascunho porque o campo pode ter sido reaberto nesse meio-tempo, e a próxima tecla o sobrescreveria.
 */
export function returnToComposer(tabsKey: string, id: string, text: string) {
    updateReturned(tabsKey, (all) => setReturned(all, id, [...(all[id] ?? []), text]))
}

export function moveComposerDraft(tabsKey: string, from: string, to: string) {
    update(tabsKey, (drafts) => moveDraft(drafts, from, to))
    updateReturned(tabsKey, (all) => (all[from] ? setReturned(setReturned(all, from, []), to, [...(all[to] ?? []), ...all[from]]) : all))
}

/** Envios devolvidos que esperam fora do campo, na aba do rascunho (sem `draftId`, só enquanto o campo existir). */
export function useReturnedDrafts(draftId: string | undefined) {
    const { tabsKey } = useOpexScope()
    const [local, setLocal] = useState<string[]>(NO_TEXTS)
    const stored = usePersistentState(returnedDraftsKey(tabsKey), returnedSchema, NONE_RETURNED).value
    const change = useCallback(
        (next: (texts: string[]) => string[]) => {
            if (draftId) updateReturned(tabsKey, (all) => setReturned(all, draftId, next(all[draftId] ?? [])))
            else setLocal(next)
        },
        [tabsKey, draftId],
    )
    /** Devolve ao campo, na montagem, os que couberem junto do rascunho; `null` = nada mudou. */
    const absorb = useCallback(
        (current: string): string | null => {
            const texts = draftId ? (readPersistentState(returnedDraftsKey(tabsKey), returnedSchema, NONE_RETURNED)[draftId] ?? []) : []
            const kept: string[] = []
            const text = texts.reduceRight((joined, item) => {
                const next = joinDrafts(item, joined)
                if (next === null) kept.unshift(item)
                return next ?? joined
            }, current)
            if (kept.length === texts.length) return null
            change(() => kept)
            return text
        },
        [tabsKey, draftId, change],
    )
    return { texts: draftId ? (stored[draftId] ?? NO_TEXTS) : local, change, absorb }
}

/**
 * Rascunho de uma aba no escopo atual: `initial` lido na montagem e `save` a cada mudança. Sem
 * `draftId`, nada é lido nem gravado.
 */
export function useComposerDraft(draftId: string | undefined) {
    const { tabsKey } = useOpexScope()
    const [initial] = useState(() => (draftId && typeof window !== "undefined" ? readComposerDraft(tabsKey, draftId) : ""))
    const save = useCallback(
        (text: string) => {
            if (draftId) saveComposerDraft(tabsKey, draftId, text)
        },
        [tabsKey, draftId],
    )
    return { initial, save }
}

/** Esquece os rascunhos das sessões que não existem mais (como as abas). */
export function usePruneComposerDrafts(sessions: readonly OpexSessionDto[] | undefined) {
    const { tabsKey } = useOpexScope()
    useEffect(() => {
        if (!sessions) return
        update(tabsKey, (drafts) => pruneDrafts(drafts, sessions))
        updateReturned(tabsKey, (all) => pruneDrafts(all, sessions))
    }, [sessions, tabsKey])
}

/** Para a "Nova sessão" mover o rascunho no escopo atual. */
export function useMoveComposerDraft() {
    const { tabsKey } = useOpexScope()
    return useCallback((from: string, to: string) => moveComposerDraft(tabsKey, from, to), [tabsKey])
}
