"use client"

import { Activity, Boxes, Server } from "lucide-react"
import { CadastroSearchPicker, type CadastroSearchPickerOption } from "@/components/list/CadastroSearchPicker"
import { FilterGroup } from "@/components/list/FilterGroup"
import { ListFilters } from "@/components/list/ListFilters"
import { ENVIRONMENT_HEALTHS, ENVIRONMENT_ORIGINS, normalizeMachineFilter, ORIGIN_LABELS, type EnvironmentFilters, type EnvironmentOrigin } from "../filters"
import { MACHINE_LABELS } from "../schemas"
import type { EnvironmentListServerDto } from "../types"
import { HEALTH_LABELS } from "../view"

/** Opções de "Máquina" (OPE-242): cada servidor (o do Opex primeiro) e o PC. */
export function machineFilterOptions(servers: readonly Pick<EnvironmentListServerDto, "id" | "name">[]): CadastroSearchPickerOption[] {
    return [...servers.map((server) => ({ value: server.id, label: server.name })), { value: "pc", label: MACHINE_LABELS.pc }]
}
const HEALTH_OPTIONS: CadastroSearchPickerOption[] = ENVIRONMENT_HEALTHS.map((value) => ({ value, label: HEALTH_LABELS[value] }))

/** Os campos que a barra edita (o filtro do dono e o do portal, OPE-265, têm o mesmo formato). */
type FiltersShape = Pick<EnvironmentFilters, "q" | "machines" | "healths"> & { origins: EnvironmentOrigin[] }

/**
 * Filtros da lista `/ambientes` (OPE-211): busca, máquina, situação e origem (gerenciados e não gerenciados). O portal
 * do cliente (OPE-265) usa a mesma barra com as opções de Máquina da própria lista, sem "Não gerenciado" e com outra ajuda
 * na busca; sem essas props, o dono não muda.
 */
export function EnvironmentsFiltersBar<F extends FiltersShape>({
    filters,
    setFilters,
    onClear,
    total,
    servers = [],
    machineOptions: customMachines,
    origins = ENVIRONMENT_ORIGINS,
    searchPlaceholder = "Buscar por nome, serviço, porta ou pasta",
}: {
    filters: F
    setFilters: (update: (prev: F) => F) => void
    onClear: () => void
    total: number
    servers?: readonly Pick<EnvironmentListServerDto, "id" | "name" | "isDefault">[]
    machineOptions?: CadastroSearchPickerOption[]
    origins?: readonly F["origins"][number][]
    searchPlaceholder?: string
}) {
    const opexId = servers.find((server) => server.isDefault)?.id ?? null
    const machineOptions = customMachines ?? (servers.length ? machineFilterOptions(servers) : [{ value: "server", label: MACHINE_LABELS.server }, { value: "pc", label: MACHINE_LABELS.pc }])
    const originOptions: CadastroSearchPickerOption[] = origins.map((value) => ({ value, label: ORIGIN_LABELS[value] }))
    return (
        <ListFilters total={total} search={{ value: filters.q, onChange: (q) => setFilters((prev) => ({ ...prev, q })), placeholder: searchPlaceholder, label: "Busca" }} onClear={onClear}>
            <FilterGroup label="Máquina" className="min-w-[150px] flex-1">
                <CadastroSearchPicker icon={Server} aria-label="Máquina" pluralNoun="máquinas" searchPlaceholder="Buscar máquina..." options={machineOptions} selected={!customMachines && servers.length ? normalizeMachineFilter(filters.machines, opexId) : filters.machines} onSelect={(values) => setFilters((prev) => ({ ...prev, machines: values }))} />
            </FilterGroup>
            <FilterGroup label="Situação" className="min-w-[160px] flex-1">
                <CadastroSearchPicker icon={Activity} aria-label="Situação" pluralNoun="situações" searchPlaceholder="Buscar situação..." options={HEALTH_OPTIONS} selected={filters.healths} onSelect={(values) => setFilters((prev) => ({ ...prev, healths: values as F["healths"] }))} />
            </FilterGroup>
            <FilterGroup label="Origem" className="min-w-[160px] flex-1">
                <CadastroSearchPicker icon={Boxes} aria-label="Origem" pluralNoun="origens" searchPlaceholder="Buscar origem..." options={originOptions} selected={filters.origins} onSelect={(values) => setFilters((prev) => ({ ...prev, origins: values as F["origins"] }))} />
            </FilterGroup>
        </ListFilters>
    )
}
