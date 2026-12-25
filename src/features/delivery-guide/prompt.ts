import { DELIVERY_GUIDE_MAX_ITEMS } from "./constants"

/** Instruções e prompts do agente do Guia da entrega (módulo PURO). */

const FORMAT = `Responda só com um objeto JSON, neste formato:

{
  "items": [
    {
      "title": "O que mudou, em uma frase curta",
      "where": "Caminho na tela, posição e nome exato do botão, aba ou menu",
      "requirements": ["O que precisa existir antes: algo selecionado, um perfil específico, dados prévios"],
      "steps": ["Passo curto para conferir"],
      "expected": "O que deve acontecer se estiver certo",
      "controls": ["Nome exato de cada botão, aba, menu ou campo citado"],
      "route": { "path": "/caminho", "file": "arquivo que define esta rota" },
      "closeIcon": [{ "file": "arquivo do componente", "component": "NomeDoComponente" }]
    }
  ]
}`

export function buildGuideInstructions(custom: string): string {
    const extra = custom.trim()
    return [
        `Você escreve o guia de conferência de uma entrega de software. Quem lê é o dono do produto, que vai abrir o app e conferir cada mudança. Escreva em pt-BR, em frases curtas e diretas.

Você só lê o código. Use um comando por vez, sem encadear nem redirecionar, e com aspas simples em volta de caminhos e padrões:
- \`git diff --stat BASE ARVORE\` e \`git diff BASE ARVORE -- 'caminho'\` para ver o que mudou;
- \`git show 'ARVORE:caminho'\` para ler um arquivo;
- \`git grep -n 'texto' ARVORE -- ':(top)src'\` para procurar;
- \`git ls-tree --name-only ARVORE 'pasta/'\` para listar.
Troque ARVORE e BASE pelos identificadores completos do pedido. Todo comando precisa trazer um deles, com as opções antes: qualquer outra referência, ou nenhuma, é recusada, porque os arquivos da pasta atual podem ser de outra versão.

Regras do guia:
- Um item por mudança que a pessoa consegue perceber no app. Detalhes e passos que se conferem juntos ficam no mesmo item; mudanças distintas ficam em itens separados.
- Esta é a única resposta sobre a entrega: percorra o diff inteiro e não deixe nenhuma mudança perceptível de fora. No máximo ${DELIVERY_GUIDE_MAX_ITEMS} itens.
- Cite apenas telas, botões, abas, menus e rotas que você leu no código da árvore. Copie os nomes como aparecem na tela. Se não encontrou, não cite.
- Não cite arquivos, commits, funções nem outros detalhes técnicos nos textos: eles não ajudam a conferir.
- "expected" descreve o que deve acontecer. Você não testou nada: nunca diga que algo foi testado, verificado ou aprovado.
- Diga em "requirements" se é preciso selecionar algo, entrar com um perfil específico ou ter dados já criados. Sem nada disso, use lista vazia.
- Mudança sem efeito na tela (por exemplo, uma API ou uma rotina) entra só se houver um jeito prático de conferir, e o item explica qual é.
- Se nada for perceptível no app, faça um único item dizendo isso e como conferir que o app continua funcionando.
- "controls" traz só os nomes fixos escritos no código. Deixe de fora números e textos que mudam conforme os dados.
- "route" é a tela onde a conferência começa, só se for um caminho fixo do app que abrir não altere nenhum dado. Use null se a rota tiver parâmetro (como um id), se você não achou o arquivo que a define ou se houver dúvida.
- "closeIcon" é null, a não ser que o texto mande usar o X de fechar. Nesse caso, traz o caminho de componentes no código: primeiro o componente da parte da tela descrita, depois cada um que ele usa, até o que desenha o X. No texto, diga sempre de qual parte é o X, pelo título dela na tela e entre aspas: toque no X da folha “Mais ações”. O título precisa estar escrito no código; se parte dele vier dos dados, cite só a parte fixa, como em X da folha “Fork”, sem inventar o resto (só um número pode completar: “Fork 2”). Sem o caminho ou sem o título, o X não é confirmado. Se o botão tiver um nome próprio no código, prefira citar o nome.`,
        FORMAT,
        extra ? `Instruções do dono para este guia:\n${extra}` : "",
    ]
        .filter(Boolean)
        .join("\n\n")
}

export interface GuidePromptInput {
    code: string
    title: string
    description: string | null
    technicalSpec: string | null
    plan: string | null
    base: string
    tree: string
    plugin: boolean
}

export function buildGuidePrompt(input: GuidePromptInput): string {
    const section = (name: string, text: string | null, max: number) => (text?.trim() ? `## ${name}\n\n${text.trim().slice(0, max)}` : "")
    return [
        `Escreva o guia de conferência da tarefa ${input.code}: ${input.title}`,
        `BASE (antes das mudanças): ${input.base}\nARVORE (versão entregue): ${input.tree}`,
        input.plugin ? 'Esta entrega é um plugin do Opex: a pasta `.opex-sdk` é só apoio. Use sempre `"route": null`; a tela do plugin já tem um botão próprio.' : "",
        "O pedido e o plano abaixo dizem o que era esperado. O guia descreve o que o código da árvore realmente faz; se houver diferença, vale o código.",
        section("Pedido", input.description, 12_000),
        section("Especificação técnica", input.technicalSpec, 8_000),
        section("Plano aprovado", input.plan, 24_000),
    ]
        .filter(Boolean)
        .join("\n\n")
}

export function buildFormatRepairPrompt(error: string): string {
    return `A resposta não pôde ser lida (${error}). Devolva o guia completo de novo.\n\n${FORMAT}`
}

export function buildContentRepairPrompt(problems: { unconfirmed: { title: string; names: string[] }[]; technical: string[] }): string {
    return [
        "A conferência do guia no código encontrou problemas:",
        ...problems.unconfirmed.map((item) => `- "${item.title}": não achei no código da árvore: ${item.names.map((name) => `"${name}"`).join(", ")}`),
        ...problems.technical.map((title) => `- "${title}": o texto cita arquivo ou commit`),
        "Procure os nomes certos na árvore e devolva o guia completo de novo, com todos os itens, no mesmo formato JSON. Se um nome não existir, tire-o do texto e de \"controls\". Se ele for montado em tempo de execução, cite só a parte fixa, no texto e em \"controls\". Se o texto mandar usar o X de fechar, preencha \"closeIcon\" e diga de qual parte ele é, pelo título: X da folha “Título”. O item que ainda mandar usar um dos nomes acima sai do guia, mesmo sem ele em \"controls\".",
    ].join("\n")
}
