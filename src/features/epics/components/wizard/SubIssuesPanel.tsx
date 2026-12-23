"use client"

import { useMemo, useState } from "react"
import Fuse from "fuse.js"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { ListChecks, Loader2, Search } from "lucide-react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { useSubIssues } from "../../hooks/useEpicOperation"
import { issueRefKey, parseIssueRef } from "../../keys"
import { includeCandidates, type EpicDraft } from "../../wizard-draft"
import { CandidatesList } from "./CandidatesList"

interface SubIssuesPanelProps {
    draft: EpicDraft
    onChange: (update: (draft: EpicDraft) => EpicDraft) => void
}

/** Traz as entregas de uma issue que já as organiza como sub-issues: consulta, busca, escolha e vínculos atuais. */
export function SubIssuesPanel({ draft, onChange }: SubIssuesPanelProps) {
    const reduceMotion = useReducedMotion()
    const [value, setValue] = useState("")
    const [invalid, setInvalid] = useState(false)
    const [issue, setIssue] = useState<string | null>(null)
    const [term, setTerm] = useState("")
    const query = useSubIssues(issue)
    const candidates = query.data?.candidates
    const fuse = useMemo(() => new Fuse(candidates ?? [], { keys: ["title", "task.code", { name: "issue", getFn: (item) => (item.issue ? `${item.issue.repo}#${item.issue.number}` : "") }], threshold: 0.35, ignoreLocation: true }), [candidates])
    const visible = term.trim() ? fuse.search(term.trim()).map((result) => result.item) : (candidates ?? [])
    const suggested = visible.filter((candidate) => candidate.selected)
    const parent = query.data && `${query.data.issue.repo}#${query.data.issue.number}`

    const search = () => {
        const ref = parseIssueRef(value)
        setInvalid(!ref)
        if (!ref) return
        const next = issueRefKey(ref).slice("issue:".length)
        setTerm("")
        if (next === issue) void query.refetch()
        else setIssue(next)
    }
    const view = !issue ? null : query.isFetching ? "loading" : query.isError ? "error" : "ready"

    return (
        <div className="space-y-3">
            <Field id="epic-sub-issues" label="Trazer as sub-issues de uma issue" error={invalid ? "Informe dono/repo#123 ou a URL da issue" : undefined}>
                <div className="flex gap-2">
                    <Input
                        id="epic-sub-issues"
                        value={value}
                        placeholder="dono/repo#123 ou a URL da issue"
                        aria-invalid={invalid || undefined}
                        onChange={(event) => {
                            setValue(event.target.value)
                            setInvalid(false)
                        }}
                        onKeyDown={(event) => {
                            if (event.key !== "Enter" || event.nativeEvent.isComposing) return
                            event.preventDefault()
                            search()
                        }}
                    />
                    <Button type="button" variant="outline" className="shrink-0" onClick={search} disabled={!value.trim() || query.isFetching}>
                        {query.isFetching ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />} Buscar sub-issues
                    </Button>
                </div>
            </Field>
            <AnimatePresence mode="wait" initial={false}>
                {view && (
                    <motion.div key={view} initial={{ opacity: 0, y: reduceMotion ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
                        {view === "loading" && (
                            <div className="space-y-1.5" role="status" aria-label="Buscando sub-issues">
                                <Skeleton className="h-9 w-full" />
                                <Skeleton className="h-14 w-full" />
                                <Skeleton className="h-14 w-full" />
                            </div>
                        )}
                        {view === "error" && <ErrorState title="Não foi possível buscar as sub-issues" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />}
                        {view === "ready" && query.data && (
                            <div className="space-y-3 rounded-md border p-3">
                                <p className="break-words text-sm">
                                    <span className="font-mono text-xs font-semibold text-primary">{parent}</span> {query.data.issue.title}
                                </p>
                                {query.data.warnings.map((warning) => (
                                    <p key={warning} className="break-words text-xs text-warning">
                                        {warning}
                                    </p>
                                ))}
                                {query.data.candidates.length === 0 ? (
                                    <p className="rounded-md border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">Esta issue não tem sub-issues. Para trazer só ela, use o campo acima.</p>
                                ) : (
                                    <>
                                        <div className="flex flex-col gap-2 sm:flex-row">
                                            <Input value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Buscar por código, número ou título" aria-label="Buscar nas sub-issues" />
                                            <Button type="button" variant="outline" className="shrink-0" disabled={!suggested.length} onClick={() => onChange((current) => includeCandidates(current, query.data, suggested.map((item) => item.key)))}>
                                                <ListChecks className="h-4 w-4" aria-hidden /> Incluir {suggested.length} {suggested.length === 1 ? "disponível" : "disponíveis"}
                                            </Button>
                                        </div>
                                        {visible.length ? <CandidatesList draft={draft} preview={query.data} visible={visible} title="Sub-issues" onChange={onChange} /> : <p className="py-4 text-center text-sm text-muted-foreground">Nenhuma sub-issue encontrada com esse termo.</p>}
                                        <p className="text-xs text-muted-foreground">No GitHub, uma issue tem um só pai: as que você incluir saem de {parent} e passam para este épico.</p>
                                    </>
                                )}
                            </div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    )
}
