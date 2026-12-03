"use client"

import type { ReactNode } from "react"
import { Plus } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { FieldTrigger } from "@/components/ui/field-trigger"
import { SearchPicker } from "@/components/ui/search-picker"
import { cn } from "@/lib/utils"
import { READINESS_LABELS, READINESS_VARIANTS } from "../../server-view"
import type { EnvironmentServerDto } from "../../types"

/** Ponto do estado da conexão: último teste ok, falhou ou nunca testado. */
export function ConnectionDot({ server }: { server: Pick<EnvironmentServerDto, "lastTest"> }) {
    const state = !server.lastTest ? "never" : server.lastTest.ok ? "ok" : "failed"
    const label = state === "ok" ? "Último teste de conexão ok" : state === "failed" ? "O último teste de conexão falhou" : "Conexão nunca testada"
    return <span role="img" aria-label={label} title={label} className={cn("inline-block h-2 w-2 shrink-0 rounded-full", state === "ok" ? "bg-success" : state === "failed" ? "bg-destructive" : "bg-muted-foreground/50")} />
}

const address = (server: Pick<EnvironmentServerDto, "host" | "username">) => (server.host ? `${server.username ?? "usuário?"}@${server.host}` : "sem host")

/** Uma linha do servidor (nome, selos, `usuário@host` e o ponto da conexão), na lista e no campo. */
function ServerLine({ server, compact = false }: { server: EnvironmentServerDto; compact?: boolean }): ReactNode {
    return (
        <span className="flex min-w-0 items-center gap-2">
            <ConnectionDot server={server} />
            <span className="truncate font-medium">{server.name}</span>
            {server.isDefault ? <Badge variant="secondary">Padrão</Badge> : null}
            {server.readiness !== "ready" ? <Badge variant={READINESS_VARIANTS[server.readiness]}>{READINESS_LABELS[server.readiness]}</Badge> : null}
            {!compact ? <span className="truncate font-mono text-xs text-muted-foreground">{address(server)}</span> : null}
        </span>
    )
}

interface ServerPickerProps {
    id: string
    servers: readonly EnvironmentServerDto[]
    /** Servidor escolhido (`null` = o Servidor do Opex). */
    value: string | null
    onChange: (server: EnvironmentServerDto) => void
    loading?: boolean
    invalid?: boolean
    disabled?: boolean
    /** Com a função, o rodapé oferece "+ Novo servidor" (o editor de ambiente abre o painel). */
    onCreate?: () => void
}

/**
 * Escolha do servidor de um ambiente (OPE-242), sobre o `SearchPicker`: o Servidor do Opex fixado no topo com o selo
 * Padrão, os outros com `usuário@host`, o ponto da conexão e a prontidão; busca por nome e host.
 */
export function ServerPicker({ id, servers, value, onChange, loading, invalid, disabled, onCreate }: ServerPickerProps) {
    const selected = value ? servers.find((server) => server.id === value) : servers.find((server) => server.isDefault)
    return (
        <SearchPicker
            trigger={<FieldTrigger id={id} placeholder="Escolha o servidor" invalid={invalid} disabled={disabled} value={selected ? <ServerLine server={selected} compact /> : undefined} />}
            items={servers}
            getKey={(server) => server.id}
            searchKeys={["name", "host", "username"]}
            pinFirst={(server) => server.isDefault}
            renderItem={(server) => <ServerLine server={server} />}
            onPick={onChange}
            loading={loading}
            disabled={disabled}
            matchTriggerWidth
            searchLabel="Buscar servidor"
            listLabel="Servidores"
            emptyText="Nenhum servidor cadastrado"
            emptySearchText="Nenhum servidor encontrado"
            footer={
                onCreate ? (
                    <button type="button" className="flex w-full items-center gap-1.5 rounded-sm px-2 py-1.5 text-left text-sm text-primary hover:bg-muted" onClick={onCreate}>
                        <Plus className="h-3.5 w-3.5" aria-hidden /> Novo servidor
                    </button>
                ) : undefined
            }
        />
    )
}
