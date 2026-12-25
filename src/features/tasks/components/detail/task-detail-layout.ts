/**
 * Grade da página da tarefa (dono e portal), compartilhada com o skeleton. As colunas são `minmax(0, 1fr)` (é o que
 * `grid-cols-1` gera): com a coluna implícita `auto`, um texto de uma linha só da lateral (descrição do repositório,
 * nome do cliente) alargava a página inteira no celular e o painel das abas saía cortado (OPE-284).
 */
export const TASK_DETAIL_GRID = "grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]"
