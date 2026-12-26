# Documentação de Contexto para IA — Opex

Esta pasta contém documentação estruturada para desenvolvimento assistido por IA no Opex.

O Opex é um app Next.js **de uso pessoal** (um único dono, protegido por login com credenciais
`ADMIN_*`; roda localmente, em Docker ou publicado na internet) para gerenciar as tarefas e apontar
horas, com um módulo de **Integrações** para guardar credenciais e configurar os serviços usados. Os
**usuários** existem apenas no **portal do cliente** de Orçamentos (login por URL/usuário). O core
(tema/componentes, layout, integrações, Pusher, crons) foi copiado do CRM Marketing Campanhas
(`~/code/crm-marketing-campanhas`, branch `dev`).

## Índice de Arquivos

### Diretrizes Gerais

**[use-sempre-que-desenvolver.md](./use-sempre-que-desenvolver.md)**
- Regras e princípios fundamentais do projeto
- Nomenclatura e estrutura de arquivos
- Auditoria, logging, tratamento de erros, testes e segurança

### Tema, Componentes e Experiência

**[use-para-atualizar-tema-e-componentes-ui.md](./use-para-atualizar-tema-e-componentes-ui.md)**
- Tema escuro fixo (primária `#8000FF`)
- Shadcn/Radix, kit de listas, sonner, lucide-react, date-fns
- Animações com Framer Motion, mock em testes
- Formulários, filtros na URL, listas virtualizadas

### Port do My Tasks

**[my-tasks-port-ope-80.md](./my-tasks-port-ope-80.md)**
- Recursos do My Tasks ainda ausentes no Opex (blocos A–F aprovados), o que já existe e o que fica de fora

### Diretrizes e Decisões Arquiteturais

**[use-diretrizes-do-projeto.md](./use-diretrizes-do-projeto.md)**
- Visão geral da arquitetura
- Decisões técnicas e suas motivações
- Padrões de segurança, API, UI, testes e documentação

## Módulos (`modules/`)

| Arquivo | Módulo | Quando consultar |
|---|---|---|
| `modules/layout.md` | Layout e navegação | Shell, sidebar, menu (`APP_NAV`), páginas e 404 |
| `modules/pwa.md` | App instalável (PWA) | Manifest, ícones (geração com `scripts/generate-pwa-icons.ts`), service worker (o que vai e o que nunca vai para o cache, versão por build), página offline, rotas públicas, safe areas e requisito de HTTPS |
| `modules/push-notifications.md` | Notificações do navegador | Web Push quando uma mesa espera o dono (OPE-286): o que avisa, um aviso por pedido, envio e chaves VAPID, service worker, Configurações › Notificações |
| `modules/settings.md` | Configurações e seletor de cores | Configurações › Aparência (`/configuracoes/aparencia`): cores favoritas, seletor de cores único (`ColorPicker`/`ColorPaletteField`), cores em hex (`src/lib/colors.ts`) e as ferramentas `appearance` do Agente Opex |
| `modules/editor-mode.md` | Modo Vim nos campos de texto | Alternância (`Ctrl+Tab`/`Ctrl+Shift+Alt+V`), selo de modo, números de linha, Ctrl+J/Ctrl+E, comandos `:` e exclusões |
| `modules/dashboard.md` | Dashboards | Página inicial (`/dashboard`, acima de Tarefas): KPIs e gráficos de tarefas, financeiro, horas agênticas e central de desenvolvimento, período global e tempo real |
| `modules/auth.md` | Login, usuários e sessão | O dono (`ADMIN_*`), usuários de cliente (scrypt), cookie assinado com tipo de sessão, guarda do middleware, entrada do portal por URL e logout |
| `modules/tasks.md` | Tarefas | Kanban/tabela locais, colunas configuráveis, projetos (repositórios), lote, página da tarefa |
| `modules/epics.md` | Épicos | Épicos e dependências: tarefa principal, filhas, coluna própria, trava de início por merge comprovado, criação/conversão retomáveis e sincronização com sub-issues e bloqueios do GitHub; galeria e grafo interativo com edição visual; execução manual, assistida ou automática pela fila das centrais, com limite em paralelo, pausa, ciclos e métricas; modo Saúde, análises e propostas no grafo |
| `modules/repository-recency.md` | Repositórios usados recentemente | Ordenação "selecionado recentemente" dos seletores de repositório (filtros, formulário de tarefa e prévia) do dono e do portal |
| `modules/time.md` | Controle de horas | Controle de horas agêntico: períodos das mesas (abre/pausa/fecha), uso (tokens/custo), Horas agênticas (`/tarefas/horas`, somente leitura) |
| `modules/integrations.md` | Integrações e agendador | Central na biblioteca `@nandobfer/integracoes` (registro, adaptadores, extensões, rotas e página catch-all); Pusher, API interna (OpenAPI + tokens de sistema), Crons, GitHub, SMTP e Storage S3; abas na página da integração; Google Drive em desenvolvimento |
| `modules/builder-machine.md` | Builder Machine | Prévias no Docker do PC (WSL) por túnel SSH: ativação pela integração `builder_machine`, chave do servidor, túnel, preparo do PC por diferença, containers do PC, rotina de limpeza e a exceção arquitetural (comandos no host fora dos agentes) |
| `modules/ai.md` | Provedores de IA e Agentes | Provedores de IA × Agentes (OPE-230, decisões D1–D5, Vercel AI Gateway, core de agentes da lib); o que é biblioteca (`/ia`) e o que é extensão do Opex; provedor customizado OpenAI compatible; OpenCode, Gemini e JEV (decisão estruturada), `/integracoes/provedores-ia` e `/integracoes/ia` (uma aba por agente, abas fundidas Orçamentista e Catalogador, links antigos), abas por provedor (Configuração/Modelos/Consumo) e painel de consumo do OpenCode, features "Resumos de tarefas", "Tags de tarefas", "Orçamentos" (prévia), "Estimar prazos" e "Agente Refinador"; remoção de "Entender tarefas" |
| `modules/project-bootstrap.md` | Bootstrap de projeto (Agente de Bootstrap) | Nome novo na Nova central cria o repositório e provisiona o ambiente (OPE-215): assistente de 5 etapas em `/integracoes/ia/bootstraps`, sessão longa do OpenCode com as skills do host, conferência no host, vínculo, central, ambiente e deploy com volta ao agente, catálogo de tecnologias, aba Agente de Bootstrap e retomada |
| `modules/refinement.md` | Refinar tarefa (Agente Refinador) | Instruções por texto ou skill do OpenCode, botão na página da tarefa que abre a aba "Especificação técnica", sessão longa do OpenCode que faz perguntas e reescreve a especificação técnica, retomada em segundo plano |
| `modules/orcamentos.md` | Orçamentos (clientes e portal) | Integração **Clientes** (`/integracoes/clientes`; id `orcamentos`), clientes com usuários e token, portal autenticado por sessão (`/cliente`) com sidebar (Dashboard, Tarefas, Ambientes, Financeiro, Usuários), custo × faturamento, prévia por IA + tags + estimativa e criação da tarefa |
| `modules/finance.md` | Financeiro | Faturamento das tarefas concluídas **e dos serviços** por cliente (`/financeiro`): valor pelo snapshot, conclusão derivada da auditoria, serviços manuais e filtros de período, clientes e repositórios |
| `modules/services.md` | Serviços | Lançamentos manuais de faturamento (`/financeiro/servicos`): cliente obrigatório, repositório/tarefa opcionais, três campos reativos (`H:mm`/R$), IA (título/resumo/tags), anexos e soft delete |
| `modules/agentic-dev.md` | Desenvolvimento agêntico | Centrais por projeto (repositório), mesa de trabalho (plano → implementação em worktree → prévia docker → PR → merge), OpenCode `@opencode/client`, `/desenvolvimento` |
| `modules/environments.md` | Ambientes | Ambientes Docker Compose no servidor e no PC (`/ambientes`): deploy com registry local nas 4 combinações de build/execução, log ao vivo, retomada, adotar, mover, registry, Agente Opex e o portal do cliente (`/cliente/ambientes`, estado + implantar/levantar/reiniciar do admin) |
| `modules/engramind.md` | Engramind | Integração `engramind` (gestão do serviço de memórias em Rust): conexão e bootstrap do token, configurações, provedores, apps/agentes/tokens, operação, variáveis de ambiente no host, página `/engramind` (canais, assinaturas, memórias, importação), webhook assinado e ferramentas do Agente Opex |
| `modules/opencode-resources.md` | Serviço e recursos do OpenCode | Aba Controles (status, logs, iniciar/parar/reiniciar/atualizar por SSH, backups) e abas Skills, Agentes, Comandos, Plugins e MCPs (escopo global/projeto, ligar/desligar, instalar/atualizar, teste de MCP), ferramentas do Agente Opex |
| `modules/opencode-quota.md` | Quota do OpenCode | Painel no item "Servidor e quota" da barra lateral (único lugar desde a OPE-228) com a quota do plugin `opencode-quota` (RPC `slkiser.opencode-quota` no `opencode serve`, sem TUI), visão compacta, recolher por provedor, rotina de 1 min e tempo real; e a assinatura OpenCode Go lida do Console (% do mês, janelas, previsão e gráfico) na aba Consumo do Go |
| `modules/host-metrics.md` | Recursos do servidor | CPU, RAM, swap e disco da máquina do OpenCode (RPC `opencode-htop.stats` com fallback pelo shell) no painel "Servidor e quota" da barra lateral do dono, com bolinhas de status, rotina em segundos e tempo real |
| `modules/telemetry.md` | Telemetria | Uso, erros e tempo das operações com o SDK `@nandobfer/integracoes/telemetria` (piloto: lista de Tarefas): lotes do navegador, resumos por hora no MongoDB, Prometheus, Umami, versão publicada e a tela `/integracoes/telemetria` (diagnóstico e cobertura dos projetos) |
| `modules/observability.md` | Observabilidade dos projetos | Uso, erros e tempo por versão, tarefa e épico: cadastro dos projetos e do mapeamento das métricas, consolidação por hora do Prometheus, versões e entregas, vínculos confirmados pelo dono, comparação com amostra e cobertura, ocorrências, contrato de leitura dos agentes e MCP com concessão temporária |
| `modules/maddox-agent.md` | Agente Maddox | Agente de chat sobre o OpenCode (mesmo item e popover do Agente Opex, troca no cabeçalho, Ctrl+Shift+M), ferramentas nativas do OpenCode + ferramentas do Opex pelo servidor MCP do Opex, modelo por sessão, cor, memórias próprias, aba em `/integracoes/ia` e ativação por cliente |
| `modules/opex-agent.md` | Agente Opex | Assistente por chat (item da barra lateral, Ctrl+Shift+O) com ferramentas que chamam os serviços reais, confirmação de ações destrutivas, arquivos no chat via S3 assinado, sessões, streaming NDJSON e aba de configuração em `/integracoes/ia` |
| `modules/adversarial-agent.md` | Agente Adversário | Revisão da implementação da mesa com contexto limpo (OpenCode só leitura) antes da prévia ou do PR: criticidade em 5 níveis, correção automática ou com confirmação, rodadas, contexto configurável, memórias e histórico (aba `agente-adversario` de `/integracoes/ia`); páginas `/agente-adversario` (rodadas com filtros + Memórias) e `/agente-mentor` (execuções do Mentor com filtros) |
| `modules/architect-agent.md` | Agente Arquiteto | Diagrama da arquitetura do plano aprovado da mesa, paralelo ao desenvolvimento (OpenCode só leitura): grafo semântico validado por Zod, aba "Arquitetura (N)" com React Flow (camadas com dagre e mapa mental com d3-hierarchy), profundidade em 5 níveis, ajustes por versão, exportação Mermaid/Markdown/PNG e a aba `agente-arquiteto` de `/integracoes/ia` |
| `modules/delivery-guide.md` | Guia da entrega (OPE-282) | Aba "Entregue (N)" da mesa: o que mudou, onde encontrar e como conferir, gerado por um agente só de leitura em paralelo à prévia e ao PR, uma execução automática por mesa (OPE-285) e as demais a pedido do dono, com aviso de guia de versão anterior e conferência de nomes e rotas no servidor |
| `modules/agent-metrics.md` | Agentes: páginas e métricas | Categoria Agentes da sidebar (catálogo único), página `/agente-<nome>` de cada agente (Visão geral com KPIs e gráficos, Histórico, Memórias, Configurar), definições das métricas, persistência sem expiração (execuções, eventos, conversas e resumo diário) e a rotina `agent-usage-daily` |
| `modules/sentinel-agent.md` | Agente Sentinela (OPE-232) | Decisões do dono no plano antes de implementar (triagem, notas, cards) e desvios do plano aprovado antes do Adversário: etapas `plan_triage`/`sentinel_review`/`sentinel_blocked`, tabela de decisão, D1–D10, triagem e conferência configuráveis separadamente com a conferência contra o que foi decidido (OPE-248), configuração global e por central, Revisão humana, calibração do limiar, APIs, eventos e a distinção do agente rotineiro "Sentinela" |
| `modules/prognostic-agent.md` | Agente Prognóstico (OPE-277, OPE-279) | Análise, sob demanda ou por acompanhamento contínuo, das entregas de um épico em produção: coleta sem IA, motores Opex e OpenCode no host com isolamento conferido, relatório validado por fatos, saúde por entrega com validade, propostas aprovadas pelo dono que viram tarefas, limites, cota e custo, `/agente-prognostico` |
| `modules/evolution-api.md` | Evolution API | Integração `evolution-api` (WhatsApp, OPE-192): pré-preenchimento pelo ambiente sem expor a chave, instância com pareamento por QR code ou código, opções, webhook de entrada com segredo e deduplicação, operações (teste, contatos/grupos/conversas com foto, consulta de número) e aba Debug |
| `modules/agent-documents.md` | Documentos dos agentes | Motor compartilhado de PDF (Gotenberg: HTML → PDF/PNG, ajuste a N páginas, guarda contra SSRF) e de arquivos dos agentes (espaço `agent-files/` no bucket, catálogo `agent_files`, URLs temporárias pelo Endpoint público), grupo de ferramentas Documentos, currículo no modelo aprovado e migração do Candidatador (OPE-210) |
| `modules/secretary-agent.md` | Agente Secretário | Agente que responde no WhatsApp do dono com a personalidade dele (OPE-192): configuração, critérios com precedência, turno com agrupamento e conferência antes de enviar, perguntar ao dono, limites e orçamento, personalidade (blocos, variantes, análise e versões), memórias por conversa, Conversas, Avisos e `/agente-secretario` |
| `modules/routine-agents.md` | Agentes rotineiros | Agentes autônomos configuráveis (OPE-130): aba Rotineiros de `/integracoes/ia`, subagente de provisionamento no Engramind, motores Opex e OpenCode no host, execuções (fila, espera viva, hibernação, confirmação), limites, gatilhos (agendados e webhook `POST /api/v1/routine-agents/{id}/runs`), páginas `/agentes-rotineiros`, entradas do dono e ferramentas do Agente Opex |
| `modules/murals.md` | Murais | Áreas visuais livres dos agentes rotineiros (OPE-255): entidade com dados (JSON) e layout (HTML/CSS/JS), operações JSON Patch com compare-and-set pela revisão, ferramentas internas nos dois motores e na conversa, iframe isolado com CSP e ponte `postMessage` (SDK `window.opex`), tema do Opex, erros do layout e uma aba por mural na página do agente |
| `modules/pr-review.md` | Agente Revisor | Critérios, agente/skill, revisão por commit, página `/agente-revisor` com filtros e integração com replanejamento e merge automático |
| `modules/github.md` | GitHub | Vínculos repositório ↔ Opex (= Projeto), mapeamento, rotina de issues → tarefas, issue ↔ tarefa |
| `modules/plugins.md` | Plugins | Extensões em runtime (OPE-172): kernel Cordis no servidor, compilação com Rolldown, versões draft → preview → stable com rollback, prévia por navegador, slots de interface, plugins de cliente só interface, telas `/plugins` e `/cliente/plugins`, SDK `plugin-sdk/` |
| `modules/deployment.md` | Deploy (CI/CD) | GitHub Actions (testes, build da imagem no runner, transferência por SCP e recriação via Compose), configuração de secrets/variables e rollback |

Novos módulos ganham um arquivo aqui quando forem implementados, conforme o fluxo obrigatório do
`AGENTS.md`.

## Quando Consultar Cada Arquivo

| Situação | Arquivo a Consultar |
|---|---|
| Regras gerais de desenvolvimento | `use-sempre-que-desenvolver.md` |
| Entender decisões arquiteturais | `use-diretrizes-do-projeto.md` |
| Tema, componente, animação, formulário ou lista | `use-para-atualizar-tema-e-componentes-ui.md` |
| Modo Vim nos campos de texto (atalhos, selo, números de linha) | `modules/editor-mode.md` |
| Tempo real (Pusher) | `use-sempre-que-desenvolver.md`, seção "Tempo real" + `modules/integrations.md` |
| Issues do GitHub viram tarefas | `modules/github.md` |
| Épicos, dependências e tarefas bloqueadas | `modules/epics.md` |
| Medir uma operação nova (telemetria) | `modules/telemetry.md` |
| Observabilidade: números, versões, vínculos e leitura pelos agentes | `modules/observability.md` |
| Diagnóstico das entregas de um épico (análises, achados, saúde, propostas, acompanhamento, ciclos) | `modules/prognostic-agent.md` |
| Murais dos agentes rotineiros (entidade, ferramentas, isolamento, ponte) | `modules/murals.md` |
| Plugins (kernel, versões, slots, tarefa do tipo Plugin) | `modules/plugins.md` + `modules/agentic-dev.md`, "Mesa Plugin" |
| Trazer recursos do My Tasks (o que falta e o que já existe) | `my-tasks-port-ope-80.md` |
| Componente que existe no CRM e ainda não foi copiado | `~/code/crm-marketing-campanhas` (somente leitura; copie e adapte) |

## Princípios-Chave

1. **Fonte de Verdade**: este aicontext reflete o estado **atual do código**. Quando algo ainda não
   existe, o documento diz explicitamente que é planejado.
2. **Atualização**: toda tarefa atualiza a doc do módulo afetado (fluxo obrigatório do `AGENTS.md`).
3. **Concisão**: documente comportamento, regras e decisões; não repita o código.
