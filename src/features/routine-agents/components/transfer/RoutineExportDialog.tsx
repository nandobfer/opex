"use client"

import { useMemo, useState } from "react"
import { ChevronsUpDown, ListChecks, Repeat, ShieldAlert } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { JsonExportDialog } from "@/components/ui/json-export-dialog"
import { SearchPicker } from "@/components/ui/search-picker"
import { apiErrorMessage } from "@/lib/api"
import { CLONE_NAME_PENDING_REASON } from "../../clone"
import { useRoutineAgents } from "../../hooks/useRoutineAgents"
import { useRoutineAgentsExport } from "../../hooks/useRoutineAgentsTransfer"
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
    if (key === ALL_OPTION_KEY) return exportable.every((id) => selected.includes(id)) ? [] : exportable
    return selected.includes(key) ? selected.filter((id) => id !== key) : [...selected, key]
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
            disabledReason={(option) => (option.pending ? CLONE_NAME_PENDING_REASON : false)}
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
            controls={picker}
            empty={selected.length === 0 ? <EmptyState icon={Repeat} title="Escolha os agentes" description='Marque os agentes no seletor acima ou "Todos".' /> : undefined}
            text={data?.json ?? null}
            textLabel="JSON dos agentes rotineiros"
            loading={exporting.isLoading}
            error={exporting.isError ? { title: "Não foi possível exportar os agentes", description: apiErrorMessage(exporting.error, "Tente de novo."), onRetry: () => void exporting.refetch() } : null}
            notice={
                <p className="flex items-start gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                    Contém as instruções e os nomes dos segredos (os valores não vão no arquivo).
                </p>
            }
        />
    )
}
