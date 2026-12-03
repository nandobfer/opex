/**
 * Leiaute das páginas de formulário com índice de seções (editor de ambiente, servidor dos ambientes),
 * compartilhado com o skeleton (`FormPageSkeleton`) para os dois terem as mesmas colunas e larguras.
 */

/** Índice das seções à esquerda (no `lg`) e as seções à direita. */
export const FORM_PAGE_GRID = "grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]"
/** Coluna das seções (uma embaixo da outra). */
export const FORM_PAGE_SECTIONS = "flex min-w-0 flex-col gap-6"
