"use client"

import { useMemo, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { AlertTriangle, ChevronsUpDown, ListChecks, Repeat, ShieldAlert } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { JsonExportDialog } from "@/components/ui/json-export-dialog"
import { SearchPicker } from "@/components/ui/search-picker"
import { apiErrorMessage } from "@/lib/api"
import { CLONE_NAME_PENDING_REASON } from "../../clone"
import { useRoutineAgents } from "../../hooks/useRoutineAgents"
import { useRoutineAgentsExport } from "../../hooks/useRoutineAgentsTransfer"
import { ROUTINE_AGENTS_FILE_MAX } from "../../transfer"
import type { RoutineAgentDto } from "../../types"

export const ALL_OPTION_KEY = "__todos"

type ExportOption = { key: string; label: string; archived: boolean; pending: boolean }

/** Opções do seletor: "Todos (N)" fixa no topo e um agente por linha (arquivados com selo; sem nome, bloqueado). */
export function exportOptions(agents: readonly RoutineAgentDto[]): ExportOption[] {
    const rows = agents.map((agent) => ({ key: agent.id, label: agent.title, archived: agent.status === "archived", pending: !agent.name.trim() }))
    const available = rows.filter((row) => !row.pending).length
    return [{ key: ALL_OPTION_KEY, label: `Todos (${available})`, archived: false, pending: false }, ...rows]
}

/** Marca ou desmarca um agente; "Todos" marca todos os exportáveis ou, já com todos marcados, limpa a escolha. */
export function toggleExportSelection(selected: readonly string[], key: string, options: readonly ExportOption[]): string[] {
    const exportable = options.filter((option) => option.key !== ALL_OPTION_KEY && !option.pending).map((option) => option.key)
    if (key === ALL_OPTION_KEY) {
        if (exportable.every((id) => selected.includes(id))) return []
        // Nunca corta em silêncio: acima do teto, "Todos" fica bloqueado (ver `exportBlockedReason`).
        return exportable.length > ROUTINE_AGENTS_FILE_MAX ? [...selected] : exportable
    }
    if (selected.includes(key)) return selected.filter((id) => id !== key)
    return selected.length >= ROUTINE_AGENTS_FILE_MAX ? [...selected] : [...selected, key]
}

export const EXPORT_LIST_PENDING_REASON = "Aguarde a lista completa dos agentes (ativos, pausados e arquivados)"
export const EXPORT_ALL_OVER_LIMIT_REASON = `Mais de ${ROUTINE_AGENTS_FILE_MAX} agentes: escolha até ${ROUTINE_AGENTS_FILE_MAX} por arquivo e exporte em lotes`
export const EXPORT_LIMIT_REACHED_REASON = `Limite de ${ROUTINE_AGENTS_FILE_MAX} agentes por arquivo: exporte o restante em outro lote`

/**
 * Por que uma opção do seletor está bloqueada (`false` = pode marcar): sem nome (gerando), "Todos" antes de as duas
 * listas carregarem ou acima do teto por arquivo, e um agente novo quando a escolha já chegou ao teto.
 */
export function exportBlockedReason(option: ExportOption, selected: readonly string[], options: readonly ExportOption[], listReady: boolean): string | false {
    if (option.pending) return CLONE_NAME_PENDING_REASON
    if (option.key === ALL_OPTION_KEY) {
        if (!listReady) return EXPORT_LIST_PENDING_REASON
        return options.filter((item) => item.key !== ALL_OPTION_KEY && !item.pending).length > ROUTINE_AGENTS_FILE_MAX ? EXPORT_ALL_OVER_LIMIT_REASON : false
    }
    return !selected.includes(option.key) && selected.length >= ROUTINE_AGENTS_FILE_MAX ? EXPORT_LIMIT_REACHED_REASON : false
}

const plural = (count: number) => (count === 1 ? "1 agente" : `${count} agentes`)

/**
 * Exportar agentes rotineiros (OPE-257): o seletor com busca abre sozinho, com "Todos" no topo; o JSON acompanha a
 * escolha (buscado no servidor, sem cache) e vem com Copiar. Leva instruções e os NOMES dos segredos, nunca valores.
 */
export function RoutineExportDialog({ open, onOpenChange, initialIds = [] }: { open: boolean; onOpenChange: (open: boolean) => void; initialIds?: readonly string[] }) {
    const current = useRoutineAgents("current", open)
    const archived = useRoutineAgents("archived", open)
    const [selected, setSelected] = useState<string[]>(() => [...initialIds])
    const agents = useMemo(() => [...(current.data ?? []), ...(archived.data ?? [])], [current.data, archived.data])
    const options = useMemo(() => exportOptions(agents), [agents])
    const exportable = options.filter((option) => option.key !== ALL_OPTION_KEY && !option.pending)
    const allSelected = exportable.length > 0 && exportable.every((option) => selected.includes(option.key))
    const selectedKeys = allSelected ? [ALL_OPTION_KEY, ...selected] : selected
    const exporting = useRoutineAgentsExport(selected, open)
    const listLoading = current.isLoading || archived.isLoading
    const listError = current.isError || archived.isError
    const listReady = current.isSuccess && archived.isSuccess
    // Trocar a escolha mantém o JSON anterior só como provisório: ele não é o da escolha atual, então não pode ser copiado.
    const jsonPending = exporting.isLoading || exporting.isPlaceholderData
    const retryList = () => {
        if (current.isError) void current.refetch()
        if (archived.isError) void archived.refetch()
    }

    const picker = (
        <SearchPicker<ExportOption>
            defaultOpen={selected.length === 0}
            trigger={
                <Button type="button" variant="outline" className="w-full justify-between bg-transparent font-normal" aria-label="Escolher os agentes a exportar">
                    <span className="flex items-center gap-2 truncate">
                        <ListChecks className="h-4 w-4 shrink-0" aria-hidden />
                        {selected.length === 0 ? "Escolha os agentes" : allSelected ? `Todos (${plural(selected.length)})` : `${plural(selected.length)} escolhido${selected.length === 1 ? "" : "s"}`}
                    </span>
                    <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
                </Button>
            }
            items={options}
            getKey={(option) => option.key}
            searchKeys={["label"]}
            pinFirst={(option) => option.key === ALL_OPTION_KEY}
            renderItem={(option) => (
                <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className={option.key === ALL_OPTION_KEY ? "truncate font-medium" : "truncate"}>{option.label}</span>
                    {option.archived ? (
                        <Badge variant="outline" className="h-4 px-1.5 py-0 text-[10px] font-normal text-muted-foreground">
                            Arquivado
                        </Badge>
                    ) : null}
                </span>
            )}
            onPick={(option) => setSelected((now) => toggleExportSelection(now, option.key, options))}
            disabledReason={(option) => exportBlockedReason(option, selected, options, listReady)}
            selectedKeys={selectedKeys}
            closeOnPick={false}
            matchTriggerWidth
            loading={listLoading}
            placeholder="Buscar agente..."
            searchLabel="Buscar agente rotineiro"
            listLabel="Agentes rotineiros"
            emptyText="Nenhum agente rotineiro"
            emptySearchText="Nenhum agente encontrado"
        />
    )
    const controls = (
        <div className="space-y-2">
            {picker}
            <p className="text-xs text-muted-foreground">Até {ROUTINE_AGENTS_FILE_MAX} agentes por arquivo; acima disso, exporte em lotes.</p>
            <AnimatePresence initial={false}>
                {listError ? (
                    <motion.div key="list-error" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        <span className="flex items-start gap-2">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                            {archived.isError ? "Não foi possível carregar os agentes arquivados" : "Não foi possível carregar os agentes ativos e pausados"}: &ldquo;Todos&rdquo; fica bloqueado até a lista completa carregar.
                        </span>
                        <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs" onClick={retryList}>
                            Tentar novamente
                        </Button>
                    </motion.div>
                ) : null}
            </AnimatePresence>
        </div>
    )
    const skipped = exporting.data?.skipped ?? []

    const data = exporting.data
    return (
        <JsonExportDialog
            open={open}
            onOpenChange={onOpenChange}
            title="Exportar agentes rotineiros"
            description={
                data && selected.length
                    ? `${plural(data.count)} no formato opex-routine-agents. Use em Importar (aqui ou em outro Opex): os agentes nascem pausados.`
                    : "Escolha os agentes: o JSON leva a configuração de cada um para Importar aqui ou em outro Opex."
            }
            controls={controls}
            empty={selected.length === 0 ? <EmptyState icon={Repeat} title="Escolha os agentes" description='Marque os agentes no seletor acima ou "Todos".' /> : undefined}
            text={data?.json ?? null}
            textLabel="JSON dos agentes rotineiros"
            loading={jsonPending}
            error={exporting.isError ? { title: "Não foi possível exportar os agentes", description: apiErrorMessage(exporting.error, "Tente de novo."), onRetry: () => void exporting.refetch() } : null}
            notice={
                <div className="space-y-2">
                    <p className="flex items-start gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                        Contém as instruções e os nomes dos segredos (os valores não vão no arquivo).
                    </p>
                    {skipped.length ? (
                        <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" data-testid="routine-export-skipped">
                            <p className="flex items-start gap-2">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                                {skipped.length === 1 ? "1 agente ficou fora do arquivo" : `${skipped.length} agentes ficaram fora do arquivo`} (o Importar o recusaria): corrija em Configurar e exporte de novo.
                            </p>
                            {/* Muitos omitidos rolam aqui dentro: o JSON e o rodapé com Copiar continuam visíveis. */}
                            <ul className="mt-1 max-h-24 space-y-0.5 overflow-y-auto pl-5" aria-label="Agentes fora do arquivo">
                                {skipped.map((item) => (
                                    <li key={item.id}>
                                        <strong className="font-semibold">{item.name}</strong>: {item.reason}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ) : null}
                </div>
            }
        />
    )
}
