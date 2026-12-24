/** Nome e instruções da leitura, iguais nas ferramentas dos agentes e no MCP. */
export const READ_TOOL_NAME = "read_observability"

export const READ_TOOL_DESCRIPTION = [
    "Lê uso, erros e tempo dos projetos em produção (somente leitura). Escolha em query:",
    "projects (situação de cada fonte), overview (totais, o que piorou, versões e comportamento), series (evolução no tempo), operations (por operação), compare (com o período anterior ou entre duas versões), evidence (ocorrências de erro e lentidão, só do Opex) e associations (operações ligadas a tarefas e o que cada versão trouxe).",
    "Toda resposta traz evidenceId, janela, fuso, unidade, amostra, cobertura, fontes e lacunas (gaps): cite o evidenceId e as lacunas ao usar um número.",
    "Regras: camada operation (ações do produto) e request (chamadas HTTP) não se somam; associação com state hypothesis não comprova a causa; verdict inconclusive não significa estável; cobertura uncollected ou unknown não significa zero uso; p50 e p95 nulos significam poucas medições ou projeto sem histograma.",
].join(" ")
