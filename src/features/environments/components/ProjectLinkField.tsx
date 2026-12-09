"use client"

import { Field } from "@/components/ui/field"
import { FieldTrigger } from "@/components/ui/field-trigger"
import { SearchPicker } from "@/components/ui/search-picker"
import { useGithubLinks } from "@/features/github/hooks/useGithub"

/** Opção "Nenhum" (chave vazia): o ambiente fica só com o dono. */
const NONE = { id: "", name: "Nenhum", repo: "" }
type Option = typeof NONE

export const PROJECT_LINK_LABEL = "Repositório do cliente"
export const PROJECT_LINK_EMPTY_HINT = "Vazio = só você vê o ambiente."

/**
 * Repositório do Opex vinculado ao ambiente adotado ou de compose gerenciado (OPE-264): os clientes com ele veem o
 * ambiente no portal. Usado no Adotar e no Editar.
 */
export function ProjectLinkField({ id, value, onChange, hint, error }: { id: string; value: string | null | undefined; onChange: (value: string | null) => void; hint?: string | null; error?: string }) {
    const links = useGithubLinks()
    const items: Option[] = [NONE, ...(links.data ?? []).map((link) => ({ id: link.id, name: link.name, repo: link.repo }))]
    const selected = value ? items.find((item) => item.id === value) : null
    const label = selected ? `${selected.name} (${selected.repo})` : value ? (links.isLoading ? "Carregando…" : "Repositório removido") : undefined
    return (
        <Field id={id} label={PROJECT_LINK_LABEL} error={error}>
            <SearchPicker
                trigger={<FieldTrigger id={id} invalid={Boolean(error)} placeholder={links.isLoading ? "Carregando…" : "Nenhum"} value={label} />}
                items={items}
                loading={links.isLoading}
                getKey={(item) => item.id || "none"}
                searchKeys={["name", "repo"]}
                pinFirst={(item) => item.id === ""}
                selectedKeys={[value || "none"]}
                renderItem={(item) => (
                    <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
                        <span className="truncate text-sm">{item.name}</span>
                        {item.repo && <span className="shrink-0 font-mono text-xs text-muted-foreground">{item.repo}</span>}
                    </span>
                )}
                onPick={(item) => onChange(item.id || null)}
                matchTriggerWidth
                searchLabel="Buscar repositório"
                listLabel="Repositórios"
                emptyText="Nenhum repositório vinculado ao Opex"
                emptySearchText="Nenhum repositório encontrado"
            />
            <p className="text-xs text-muted-foreground">
                Os clientes com este repositório veem o ambiente no portal. {hint ? `${hint}. ` : ""}
                {PROJECT_LINK_EMPTY_HINT}
            </p>
        </Field>
    )
}
