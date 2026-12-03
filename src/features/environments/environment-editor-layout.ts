/**
 * Leiaute da página Novo/Editar ambiente (OPE-211), compartilhado com o skeleton para os dois terem as
 * mesmas colunas e larguras.
 */

import { FORM_PAGE_GRID, FORM_PAGE_SECTIONS } from "@/components/form-page/form-page-layout"

/** Índice das seções à esquerda (no `lg`) e as seções à direita (o leiaute compartilhado das páginas de formulário). */
export const EDITOR_GRID = FORM_PAGE_GRID
/** Coluna das seções (uma embaixo da outra). */
export const EDITOR_SECTIONS = FORM_PAGE_SECTIONS
/** Serviços do compose: lista à esquerda e o painel do serviço à direita (no `lg`). */
export const SERVICES_GRID = "grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]"
/** Linha da lista de serviços (o skeleton usa a mesma altura). */
export const SERVICE_LIST_ROW = "flex min-h-14 w-full flex-col items-start gap-1 rounded-lg px-3 py-2 text-left"
