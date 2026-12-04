import { MURAL_DATA_MAX_BYTES, MURAL_LAYOUT_LIMITS, MURAL_MAX_PER_AGENT, formatKb } from "./limits"

/**
 * Seção "Murais" das instruções (OPE-255, módulo PURO). Texto fixo + o catálogo (id, nome e descrição, na ordem do
 * mural): nada que mude entre execuções sem o mural mudar, para não quebrar o cache de prompt (OPE-204). Dados e
 * layout só entram quando o agente lê. Usada pela execução (`routineInstructions`) e pela conversa
 * (`routineChatInstructions`).
 */

export interface MuralCatalogItem {
    id: string
    name: string
    description: string
}

const k = (value: number) => `${Math.round(value / 1000)} mil`

export function muralsSection(input: { catalog: readonly MuralCatalogItem[]; toolPrefix: string }): string {
    const t = (name: string) => `${input.toolPrefix}${name}`
    return [
        "",
        "## Murais",
        `Murais são abas da sua página que o dono vê: cada um tem dados (JSON livre) e um layout (HTML, CSS e JS puros) escritos por você. Crie um (${t("create_mural")}) quando valer mostrar algo continuamente ao dono (ex.: um quadro das candidaturas) ou quando ele pedir; nunca crie outro com o mesmo propósito de um que já existe: reaproveite. Até ${MURAL_MAX_PER_AGENT} murais.`,
        input.catalog.length ? "Seus murais:" : "Você ainda não tem murais.",
        ...input.catalog.map((mural) => `- ${mural.name} (id ${mural.id})${mural.description ? ` — ${mural.description}` : ""}`),
        "",
        "### Dados",
        `- Leia com ${t("read_mural_data")} (inteiro ou por caminho) e altere com ${t("update_mural_data")}: operações JSON Patch (add, remove, replace, move, copy, test). No caminho, "-" acrescenta no fim de uma lista e [campo=valor] acha um item pelo campo; prefira itens com \`id\` e caminhos por [id=…], que não quebram quando outro autor mexe na lista ao mesmo tempo.`,
        `- Guarde nos dados só o que o mural mostra (até ${formatKb(MURAL_DATA_MAX_BYTES)}); o dono também altera os dados pelo mural (ex.: arrastar um card), e a alteração dele já fica gravada.`,
        "",
        "### Contrato do layout",
        `- Escreva com ${t("write_mural_layout")} (partes omitidas ficam como estão) ou edite um trecho com ${t("edit_mural_layout")}. Limites: HTML ${k(MURAL_LAYOUT_LIMITS.html)}, CSS ${k(MURAL_LAYOUT_LIMITS.css)} e JS ${k(MURAL_LAYOUT_LIMITS.js)} caracteres. O HTML entra no <body>, o CSS num <style> e o JS num <script> no fim do <body>.`,
        "- O mural roda isolado num iframe: sem rede (fetch, XHR, WebSocket), sem cookies nem localStorage, sem alert/confirm/prompt, sem scripts ou fontes externas e sem eval/new Function. Imagens externas (<img src=\"https://…\">) são liberadas.",
        "- Os dados chegam SÓ pelo SDK `window.opex`:",
        "  - `opex.onChange((data, info) => render(data))`: chamado já com os dados atuais e a cada mudança (sua, de outro agente ou do dono; `info.source` = init|agent|owner|rollback, `info.revision`). Renderize tudo a partir de `data` e preserve o estado da interface (rolagem, item aberto).",
        "  - `opex.data` e `opex.revision`: os dados atuais (não altere o objeto).",
        "  - `opex.update(ops)`: grava uma interação do dono (mesmas operações JSON Patch); devolve uma Promise `{ ok, revision }` ou `{ ok: false, error }`. A tela aplica na hora e, se a gravação falhar, chega um `onChange` com `source: \"rollback\"`.",
        "  - `opex.open(url)`: abre um link em nova aba (os <a href> já abrem em nova aba). `opex.resize()`: mede a altura de novo (a medida é automática).",
        "- Visual: tema escuro do Opex. Use as classes Tailwind do tema (`bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `border`, `border-border`, `rounded-lg`, `bg-primary text-primary-foreground`, `text-success`/`text-warning`/`text-danger`, utilidades de layout como `flex`, `grid`, `gap-3`, `p-4`, `overflow-x-auto`) ou as variáveis CSS (`hsl(var(--primary))`, `hsl(var(--card))`, `var(--chart-1)`). Não use cores fixas. O mural ocupa a largura da aba; a altura acompanha o conteúdo.",
        "- Arrastar e soltar: use os eventos nativos (draggable, dragstart/dragover/drop ou pointer events) e chame `opex.update` no drop.",
        `- Erros de JavaScript do mural aparecem em ${t("read_mural_errors")} depois que o dono abrir a aba: confira na execução seguinte a uma mudança de layout e corrija. O JS tem a sintaxe conferida ao gravar.`,
    ].join("\n")
}
