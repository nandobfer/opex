# Módulo: IA — Provedores de IA (`/integracoes/provedores-ia`) e Agentes (`/integracoes/ia`)

Chamadas a IA do app passam por uma camada única sobre a **Vercel AI SDK** (`ai` v7). Os provedores
são integrações configuradas na tela (sem `.env`) e cada feature que usa IA escolhe provedor, modelo
e opções na própria aba da página "Agentes".

## Provedores de IA × Agentes (OPE-230)

Desde a OPE-230 (lib `@nandobfer/integracoes` **0.8.0**, correções da exclusão e da criação de customizado na 0.8.1 e na 0.8.2) a IA são **duas integrações**:

- **Provedores de IA** (`ai_providers`, `/integracoes/provedores-ia`): lista dos provedores com status, Testar e
  **Adicionar provedor customizado**; os 9 provedores fixos (os 8 de antes e o **Vercel AI Gateway**) e os
  customizados são filhos (`parent: "ai_providers"`), com página em `/integracoes/provedores-ia/<provedor>`. As
  rotinas de custo (`fx-ptax-daily`, `ai-subscription-days`, `opencode-go-usage-refresh`,
  `command-code-usage-refresh`) ficam neste hub, **com os mesmos ids** (o estado `cron_job_states` é por `jobId`).
  Desde a OPE-263 (lib **0.27.0**) a página tem abas: **Provedores** (padrão, a lista), **Cotação do dólar**
  (`?aba=cotacao-dolar`, integração `fx_ptax`) e **Preços de modelos** (`?aba=precos-modelos`, `models_dev`) — ver
  `modules/integrations.md`, "Custos de IA: PTAX e models.dev".
- **Agentes** (`ai`, `/integracoes/ia`, antes "Inteligência Artificial"): só as abas dos agentes (a primeira, Opex, é a
  padrão) e o atalho "Provedores de IA". O teste do hub confere a disponibilidade das features ligadas
  (`src/features/ai/server/agents-hub.ts`, sobre `aiAgentsTester` da lib).

Decisões do dono (30/11/2026, planejamento da OPE-230):

- **D1 — Permissões:** a lib aceita `permissions` (view/edit) opcional nos dois hubs (para o Zaturno). O Opex não
  injeta permissões (não há perfis no app do dono).
- **D2 — Ids e URLs:** `ai` continua o id de Agentes em `/integracoes/ia` (`?aba=`/`?secao=` e deep links intactos);
  os provedores **mantêm** os ids `ai_*`/`ai_custom_<slug>` (documentos, chaves, canais e consumo não mudam: só a
  mãe e a página). `/integracoes/ia/<provedor>`, `/integracoes/provedores-ia/custom-<slug>` e `/integracoes/ia?aba=provedores`
  redirecionam para a página nova, mantendo a query. Nada é recadastrado: a migração `seed-integrations-ope-230`
  só cria `ai_providers` e `ai_vercel_gateway` com `$setOnInsert`.
- **D3 — Seletores:** o Gateway e os customizados entram em todos os seletores que aceitam provedor de API (features
  de texto, Agente Opex — `OPEX_PROVIDER_IDS` com `vercel-gateway` —, motor Opex dos rotineiros e provisionamento,
  Secretário, Arquiteto com provedor direto, Mentor e as reservas desses). As mesas e os agentes só de sessão do
  OpenCode (Desenvolvedor, Refinador, Revisor, Adversário, Maddox, Bootstrap) continuam só com o OpenCode.
- **D4 — Excluir um customizado em uso:** a confirmação lista os usos e permite excluir; as configurações guardam o
  valor e os seletores mostram "Provedor removido" (a feature fica indisponível até trocar). Os usos vêm de
  `src/features/ai/server/custom-provider-usages.ts` (`configureIaServer({ customProviderUsages })`, rota
  `GET /api/ai/custom-providers/[slug]/usages`): principal, subconfigurações (`main`, `title`, `media`, `analysis`,
  `decision`...) e reservas em `ai_feature_settings`, agentes rotineiros (`opex`/`opencode`) e o modelo do
  provisionamento; só rótulos e links, nunca valores.
- **D5 — Core:** vão para a lib (`/ia/agents`, `/ia/agents/server`) o registro de agentes (`defineAiAgent`,
  `createAiAgentRegistry`; os do Opex em `OPEX_AI_AGENTS`, `src/features/ai/tabs.ts`), as configurações das features
  (`ai_feature_settings`, mesmo formato: `loadAgentSettings`/`persistAgentSettings`/`agentAvailability`/
  `assertAgentCatalog`, usados por `src/features/ai/server/settings.ts`), a corrente genérica de fallback
  (`runModelChain`/`modelChainOf`, base do `runWithFallback` e do `modelChain` da mesa) e o Gateway. **O runner de
  sessões do OpenCode fica no Opex** (`opencode-run`, `opencode-events`, `opencode-background`): depende das
  políticas da mesa (limite de provedor, segundo plano, reconexão por `activationId`) e é candidato a extração futura.

**O que é biblioteca e o que é do Opex (OPE-212, OPE-230).** A camada de provedores inteira vem do subpath `/ia` de
`@nandobfer/integracoes`: os hubs `ai_providers` e `ai`, os 9 provedores, os provedores customizados, o chaveiro com rodízio
e plano de cobrança, as abas Configuração, Modelos e Consumo, os favoritos, os testadores, `prepareModel`
e `streamAi`, os preços (DeepSeek, models.dev, Command Code, custo do Go), o billing, PTAX e models.dev e
as rotinas `fx-ptax-daily`, `ai-subscription-days`, `opencode-go-usage-refresh` e `command-code-usage-refresh`.
O código mora em `@nandobfer/integracoes/modules/integrations/ia/...` (os caminhos citados neste
documento). Ficam no Opex, como **extensões** registradas em `src/features/integrations/registry/client.tsx`:
as abas de agentes do hub (Opex, Maddox, Secretário, Orçamentista, Catalogador, Refinador, Desenvolvedor,
Arquiteto, Adversário, Revisor, Mentor e Rotineiros, com os aliases de URL), a página `ia/centrais/:id`, as
abas extras do OpenCode de sessão (Controles, Contas, Skills, Agentes, Comandos, Plugins e MCPs) e as rotas
delas; o registro de features (`loadFeature`/`availability`, `src/features/ai/`), o runtime de agentes do
OpenCode (`opencode-run`, `opencode-sessions`, `opencode-events`), o plugin opencode-quota, as memórias do
Engramind e a memória própria. A biblioteca recebe do Opex os rótulos das origens de consumo
(`configureIa`) e o gancho `onPrimaryKeyChanged` (a chave principal de Gemini, Anthropic, OpenAI e DeepSeek
vai para o Engramind; `src/lib/integrations/runtime.ts`).

## Provedor customizado (OpenAI compatible, OPE-212)

- **Criar**: botão **Adicionar provedor customizado** na página "Provedores de IA" (`/integracoes/provedores-ia`). O diálogo pede o nome e a
  URL base (`https://.../v1`) e, opcionalmente, modelos cadastrados à mão (id, rótulo e preço por milhão
  de tokens de entrada e saída, em USD). O `slug` é gerado do nome e é único; podem existir vários.
- **Dados**: o cadastro fica na coleção nova `ai_custom_providers` (`{ slug, name, baseUrl, manualModels }`);
  a configuração e o chaveiro, como os dos outros provedores, em `integration_configs` com o id
  `ai_custom_<slug>`. Excluir apaga o cadastro, a configuração e o chaveiro e **mantém o histórico de
  consumo** (rotulado com o nome gravado).
- **Página** `/integracoes/provedores-ia/custom-<slug>` (filho dinâmico do hub `ai_providers`; o caminho antigo
  `/integracoes/ia/custom-<slug>` redireciona). O link da linha na lista de Provedores de IA vem do `path` que o servidor
  calcula pelo registro ativo (com os filhos dinâmicos), não do registro do navegador, que não conhece os customizados
  (OPE-250, lib `v0.24.1`). O id na raiz, `/integracoes/ai_custom_<slug>[/<aba>]`, redireciona para a página do provedor
  quando ele existe, mantendo a query; a aba do caminho (`configuracao`, `modelos` ou `consumo`) vira `?aba=` (a padrão
  é omitida), porque o Opex não passa o roteador de abas à central e ela não acha a integração com a aba no caminho.
  Provedor inexistente, aba desconhecida ou subcaminho mais longo continuam 404 (página catch-all, pelo `getDefinition`
  da central, que só consulta o banco para ids `ai_custom_*`). Configuração (URL, Chaves de API com
  rodízio e principal), Modelos (os de `GET {baseUrl}/models` mais os manuais; manual com o mesmo id
  sobrepõe rótulo e preço), Consumo (custo pelo preço do modelo manual; sem preço, só os tokens), teste,
  debug e auditoria (entidade `ProvedorIACustomizado`). Editar e excluir pedem confirmação; a exclusão lista onde o
  provedor é usado e permite excluir (D4).
- **Teste**: `GET {baseUrl}/models` com cada chave em uso. 404 avisa (amarelo) e segue com a lista manual.
- **Geração**: `@ai-sdk/openai-compatible`, pelo `prepareModel` (o provedor `custom-<slug>`), com failover
  entre as chaves em uso como os demais.
- **Corpo da requisição (OPE-251, lib `v0.25.3`)**: seção "Corpo da requisição" no diálogo Adicionar/Editar, gravada no
  cadastro (`ai_custom_providers`):
  - **Parâmetros extras**: objeto JSON (até 8 KB, guardado como texto em `extraBodyJson`) mesclado no corpo de toda
    geração; `model`, `messages`, `stream`, `stream_options`, `tools`, `tool_choice` e o campo do identificador ligado são
    recusados. Os campos que o SDK monta com valor vencem; o extra vale onde o SDK não pôs valor. Não é lugar de segredo
    (aparece no diálogo). Serve para valores fixos como `metadata.user_ip` ou região.
  - **Identificador do usuário final** (`endUserId: { enabled, field }`, padrão `safety_identifier`): ligado, toda geração
    leva `[field]: sha256(id)` em hex (64 caracteres), nunca o id cru. Exemplo: o **Kado** (`https://api.kado.so/v1`),
    que recusa chaves comerciais sem um `safety_identifier` estável.
  - **Quem é o usuário final no Opex**: o dono, então o id é o **da instância**. O runtime registra
    `configureIaServer({ endUserId })` (`src/lib/integrations/runtime.ts`), que devolve `instanceEndUserId()`
    (`src/lib/instance-identity.ts`): um UUID gravado uma vez na coleção `instance_identity` (`{ _id: "instance", endUserId }`,
    upsert com `$setOnInsert`, E11000 relê) e guardado em memória. É o mesmo em qualquer agente ou feature (chat do Agente
    Opex, motor Opex dos rotineiros, Secretário, `streamAi`), sobrevive a reinícios e trocas de chave e é diferente entre
    instâncias (cada uma tem o seu banco, ex.: `opex` e `opex-alfredo`); a prévia usa o mesmo banco, então envia o mesmo
    valor da instância dona. Sem o gancho, a lib usaria o id de reserva do provedor (UUID no cadastro).
  - Os extras e o identificador não vão para log, auditoria (só `parametrosExtras: boolean` e o nome do campo), evento de
    tempo real nem mensagem de erro. Com o corpo customizado ligado, a lib reconstrói os erros do modelo na fronteira: o
    `APICallError` sai só com o status e o `isRetryable`, com a mensagem local "<provedor> recusou a geração
    (HTTP <status>).", sem corpo, resposta, cabeçalhos (nem o `Retry-After`; as novas tentativas usam o recuo padrão), `data`
    nem causa (o texto do
    provedor pode ecoar o hash ou qualquer extra, inclusive números; para ver o diagnóstico original, desligue a opção). Assim o `console.error` do `streamText` sem `onError` (runner do Agente Opex e motor Opex
    dos rotineiros) e o erro gravado no chat não carregam esses valores, mesmo que o provedor os ecoe. O "Testar conexão"
    continua só com `GET /models`. Desligado e sem extras, a
    requisição é a de antes. Num 429 o rodízio troca de chave e não espera o `Retry-After`.
- **Seletores**: o `AiProviderId` é a união dos fixos com `` `custom-${string}` `` (`aiProviderIdSchema`,
  `aiTextProviderIdSchema`, `aiProviderIdIn(lista)`, enum + padrão, que vira `pattern` no JSON Schema das
  ferramentas). **Lista compartilhada** (OPE-250): os seletores dos agentes e das features não montam lista fixa;
  usam `src/features/ai/provider-choices.ts` (puro), que devolve, por papel, os fixos permitidos e depois os customizados
  que vierem na situação dos provedores (`useAiProviderStatuses`/`getAiProviderStatuses`), na ordem de criação:
  `providerChoices(papel, statuses)` (o `allowed` do `AiProviderTabs`), `statusesFor(papel, statuses)` (a situação filtrada
  que vai ao `ProviderModelCard`) e `isProviderForRole(papel, id)` (servidor). Provedor customizado novo aparece em todos
  os seletores de uma vez.

  | Papel | Fixos | Onde |
  |---|---|---|
  | `text` | `AI_TEXT_PROVIDER_IDS` (com o OpenCode) | Arquiteto (provedor direto), digestor e redator do Mentor, subagente de provisionamento dos rotineiros |
  | `apiText` | `OPEX_PROVIDER_IDS` (sem o OpenCode) | Agente Opex (principal e títulos), motor Opex dos rotineiros, modelos do Secretário (agente, mídia, análise) |
  | `any` | `AI_PROVIDER_IDS` (com o JEV) | Decisor e Triador do Mentor (texto e decisão) |
  | `decision` | `OPEX_PROVIDER_IDS` + JEV | Secretário, "Quem decide o assunto" (tela, `decisionModelSchema` e ferramentas do Agente Opex) |

  As features de texto (Resumos, Tags, Estimativa, Orçamentos, Resumo de versão de plugin) e o Sentinela passam toda a
  situação ao `ProviderModelCard`, então também recebem os customizados. Ficam de fora os agentes só do OpenCode
  (Desenvolvedor, Refinador, Revisor, Adversário, Maddox e Bootstrap) e as fontes do Engramind (redator, embeddings e
  curador): nelas a inferência é do servidor do Engramind, que recebe a chave e a URL por um mapeamento fixo de provedor
  (`REDATOR_ENGRAMIND`/`EMBEDDING_ENGRAMIND`), sem lugar para um customizado. Como os fixos, o customizado só pode ser
  escolhido **conectado** (configurado e com o último teste verde ou amarelo); antes do teste, aparece desabilitado
  ("Nome: não conectado"). O rótulo da aba é o nome da situação (o nome cadastrado), não o slug (lib `v0.24.2`).
- **API**: `GET/POST /api/ai/custom-providers`, `PATCH/DELETE /api/ai/custom-providers/[slug]` (catch-all
  `src/app/api/ai/[...path]`); o resto (`keys`, `models`, `consumption`, teste) pelas rotas de sempre do
  provedor e da integração `ai_custom_<slug>`.
- **Tempo real**: `ai-custom-providers-updated` (`{ slug, action: "created" | "updated" | "deleted" }`) em
  `private-app`; o canal `private-integration-ai_custom_<slug>` (logs e status) é aceito pelo `channel-auth`
  (assíncrono) para o dono quando o provedor existe: os ids fora do registro fixo são resolvidos pela central
  (`getDefinition`, que só consulta o banco para ids no padrão `ai_custom_`); inexistente recebe 403.
- **User-Agent**: o Opex se identifica ao OpenCode Go e ao Command Code com
  `configureIa({ userAgent: { name: "Opex", url: "https://github.com/nandobfer/opex" } })` (o mesmo `User-Agent` de
  antes); sem essa configuração, a biblioteca usa a identidade neutra dela.

## Provedores

| Provedor | Integração | Pacote | Configuração |
|---|---|---|---|
| OpenCode | `ai_opencode` | `ai-sdk-provider-opencode-sdk` (5.x, OpenCode **2.x**) | URL do `opencode serve` (origem), diretório das sessões (opcional), senha (segredo) |
| Gemini | `ai_gemini` | `@ai-sdk/google` | Chaves de API do Google AI Studio (chaveiro, várias em uso com rodízio e uma principal) |
| Anthropic | `ai_anthropic` | `@ai-sdk/anthropic` | Chaves de API do Claude Console (chaveiro, várias em uso com rodízio e uma principal) |
| OpenAI | `ai_openai` | `@ai-sdk/openai` (API Responses) | Chaves de API da plataforma OpenAI (chaveiro, várias em uso com rodízio e uma principal) |
| DeepSeek | `ai_deepseek` | `@ai-sdk/deepseek` | Chaves de API da plataforma DeepSeek (chaveiro, várias em uso com rodízio e uma principal) |
| OpenCode Go | `ai_opencode_go` | `@ai-sdk/openai-compatible` (+ `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, conforme o modelo) | Chaves `oc_sk_…` da assinatura Go (chaveiro, várias em uso com rodízio e uma principal; OPE-156); gateway fixo `https://opencode.ai/inference/go` |
| Command Code | `ai_command_code` | `@ai-sdk/openai-compatible` (+ `@ai-sdk/openai` Responses e `@ai-sdk/anthropic`, conforme o modelo) | Chaves do Studio do Command Code (a mesma da CLI; chaveiro, várias em uso com rodízio e uma principal); Provider API fixa `https://api.commandcode.ai/provider/v1` (OPE-190) |
| JEV | `ai_jev` | — (HTTP TypeSafe) | Chaves de API da TypeSafe (chaveiro, várias em uso com rodízio e uma principal); URL fixa `https://api.typesafe.ai` |
| Vercel AI Gateway | `ai_vercel_gateway` | `@ai-sdk/gateway` (4.0.108, o mesmo `@ai-sdk/provider` do `ai`) | Chaves de API do AI Gateway (chaveiro, várias em uso com rodízio e uma principal); OPE-230 |

- Metadados puros (tela e servidor): `@nandobfer/integracoes/modules/integrations/ia/ai/providers` (`AI_PROVIDERS`, `AiModelDto`...).
- **OpenCode** (`@nandobfer/integracoes/modules/integrations/ia/ai/opencode`): autenticação Basic `opencode:<senha>` em toda rota.
  Catálogo pelas rotas HTTP do servidor — `GET /api/info` (exige versão 2.x), `GET /api/model`
  (modelos habilitados, id `provedor/modelo`, variantes, gratuitos = custo 0) e `GET /api/agent`
  (agentes primários e visíveis). Com diretório configurado, as consultas usam
  `?location[directory]=` — a pasta precisa existir na máquina do OpenCode (senão o servidor
  responde 404, com mensagem acionável). Em Docker, a URL precisa ser o IP do host, não `127.0.0.1`.
  Campos opcionais de **acesso SSH** (host, porta, usuário, executável, impressão digital do host e o
  segredo chave privada, área de texto) — usados só pela aba Controles (`modules/opencode-resources.md`).
  Campo público opcional **"Arquivo de quota (opencode-quota)"** (`quotaExportPath`): export do plugin
  `opencode-quota` lido pelo painel de quota de `/desenvolvimento` (`modules/opencode-quota.md`).
- **Gemini** (`@nandobfer/integracoes/modules/integrations/ia/ai/gemini`): `GET v1beta/models` (header `x-goog-api-key`), só modelos de
  texto (`generateContent`, sem embedding/imagem/áudio); modelos com `thinking` aceitam os níveis
  `low`/`medium`/`high`.
- **Anthropic** (`@nandobfer/integracoes/modules/integrations/ia/ai/anthropic`): `GET v1/models` (headers `x-api-key` e
  `anthropic-version: 2023-06-01`, paginado por `after_id`), do mais novo ao mais antigo. Variantes
  `low`/`medium`/`high` (`AI_REASONING_LEVELS`) em todos os modelos, exceto Claude 3.x anteriores ao
  3.7 (sem raciocínio).
- **OpenAI** (`@nandobfer/integracoes/modules/integrations/ia/ai/openai`): `GET v1/models` (`Bearer`), só modelos de texto (`gpt-*`,
  `o*`, `chatgpt-*`, sem embedding, áudio, imagem, realtime, transcrição, moderação, busca e
  `instruct`), mais novos primeiro. Variantes `low`/`medium`/`high` na série o e no GPT-5 em diante
  (exceto `-chat`).
- **DeepSeek** (`@nandobfer/integracoes/modules/integrations/ia/ai/deepseek`): `GET /models` (`Bearer`). Variantes `low`/`medium`/`high`
  em todos, exceto o alias `deepseek-chat` (sem raciocínio).
- **Vercel AI Gateway** (`@nandobfer/integracoes/modules/integrations/ia/ai/vercel-gateway`, OPE-230, formato do Zaturno):
  `createGateway` com o fetch do rodízio de chaves; modelos `dono/modelo` agrupados pelo dono; a chave é conferida
  pelos créditos (`/v1/credits`); o custo é o **informado** pelo Gateway em cada passo (`providerMetadata`), por isso a
  aba Consumo mostra a coluna Custo, e a aba Configuração tem o card de créditos (soma das chaves). Entra nos seletores
  de texto e no Agente Opex (D3).
- **OpenCode Go** (`@nandobfer/integracoes/modules/integrations/ia/ai/opencode-go`, OPE-154): inferência pela API do gateway do plano
  Go com a chave da assinatura, **sem sessão do OpenCode no host** e sem agente (provedor `opencode-go`,
  separado do `opencode` de sessão). Detalhes na seção "OpenCode Go" abaixo.
- **Command Code** (`@nandobfer/integracoes/modules/integrations/ia/ai/command-code`, OPE-190): inferência pela Provider API do Command Code com a
  chave do Studio, sem sessão no host e sem agente (provedor `command-code`). Detalhes na seção "Command Code"
  abaixo.
- Configuração só pela tela (chaves de API do chaveiro nos provedores diretos, cifradas, sem `env`;
  seção "Chaves de API").
- **JEV** (`@nandobfer/integracoes/modules/integrations/ia/ai/jev`): modelo TypeSafe "System One" de **decisão estruturada** (não gera
  texto). Além do catálogo (`GET v1/models`, header `Authorization: Bearer <apiKey>`), expõe
  `askJevSystemOne` (`POST v1/systemone`): envia `state` + `questions` tipadas (`choice`, `score`,
  `noul`) e devolve `answers` tipadas. É usado por "Tags de tarefas" (um `noul` por tag), por
  "Estimar prazos" (um `score` fracionário de **tempo de execução**, interpolado para horas) e,
  desde a OPE-232, pelo **Agente Sentinela** quando ele é o "quem dá a nota" (um `score` com cinco
  níveis situacionais + `noul` por categoria e por tema — ver `modules/sentinel-agent.md`). Como
  não gera texto, o JEV continua
  **fora** das features de texto (flag `supportsTextGeneration`; ver `AI_TEXT_PROVIDER_IDS`).
- **Modelos de decisão (OPE-268, lib v0.29.0)**: o JEV deixou de ser o único. O catálogo tem a modalidade
  `decision` (`?kind=decision`, `listAiModels(provider, { kind: "decision" })`, `AI_DECISION_PROVIDER_IDS` /
  `isAiDecisionProviderId`) para **Gemini** (`gemini-decision-2`, Decisions API nativa do `@ai-sdk/google` ≥ 4.0.118),
  **OpenAI** (`gpt-6-luna`, que também é texto), **Vercel AI Gateway** (modelos `type: "evaluation"` do `/v1/models`) e
  **JEV**. O `AiModelDto` ganha `modality: "decision"` e `decision` (limites e preço: `maxInputTokens`, `maxQuestions`,
  tipos de pergunta, confiança, preço por milhão e por requisição; desconhecido = `null`, tabela com fonte e data em
  `ia/ai/decision-models.ts`); a página de cada provedor mostra o selo **"Decisão"** e os limites. A chamada única
  **`decide()`** (`ia/ai/decide`, só servidor) recebe `{ provider, model }`, o estado e as perguntas no formato do JEV
  (`noul` → `boolean`, `score`, `choice`) e devolve as respostas no formato do JEV, com `usage`, `costUsd` e `apiKeyId`
  (rodízio de chaves); o JEV delega ao `askJevSystemOne` e os outros usam `experimental_decide` da SDK `ai`. Consumo:
  JEV em `ai_usage_logs`, os outros em `ai_consumption_logs` (feature como `origin`). Desde a v0.29.1: o erro do
  provedor nunca é copiado para a exceção (só classe, status e uma mensagem fixa em pt-BR, regra #1683), o `signal` do
  chamador vale também na leitura do catálogo (o prazo da nota e o cancelamento não esperam o catálogo), a recusa do
  modelo registra o consumo que veio junto, o preço segue faixas por tamanho da entrada (ex.: `gpt-6-luna` acima de
  272 mil tokens) e a escolha de texto + decisão mostra a modalidade que respondeu quando a outra falha (com "Tentar
  de novo"). A escolha de modelo
  (`ModelChoice`) leva `modality?` e o `ProviderModelCard`/`ProviderFallbackModelsField` aceitam `modalities` para
  listar texto e decisão juntos. Com a modalidade salva, o campo, a linha do fallback (`ProviderFallbackRow`) e as
  variantes usam só a entrada da mesma modalidade (v0.29.2): se o catálogo dela falhou, aparece o id salvo, sem as
  variantes do mesmo id na outra modalidade. Primeiro consumidor: a nota do Agente Sentinela (`modules/sentinel-agent.md`); os demais estão em
  "Consumidores dos modelos de decisão", abaixo. Família
  AI SDK subiu junto (`ai` 7.0.189 sobre `@ai-sdk/provider` 4.0.40; versões fixadas no `package.json` e o pin do
  provedor do OpenCode no `pnpm-workspace.yaml` alinhado).
- **Consumidores dos modelos de decisão (OPE-269)**: além do Sentinela, aceitam qualquer modelo de decisão de Gemini,
  OpenAI, Vercel AI Gateway e JEV, sempre por `decide()` e com as mesmas perguntas, faixas e limiares que o JEV já
  usava: **quem decide o assunto** no Secretário, **decisor** e **Triador** do Mentor (execuções e reorganização do
  acervo), **Tags de tarefas** e **Estimar prazos**. Nenhuma feature chama `askJevSystemOne` direto.
  **Limites do JEV:** 64 mil tokens por requisição (`maxInputTokens`) e 32 mil para o estado com uma pergunta
  (`maxQuestionTokens`), conferidos pelo próprio JEV: a estimativa local não barra a chamada, e a recusa por tamanho
  vira uma mensagem com os dois limites. Nos demais provedores a estimativa continua barrando antes da chamada. Vale
  desde a v0.29.3 da biblioteca.
  - Cada configuração ganhou `modality` opcional (`text` | `decision`). Ausente vale texto e o JEV é sempre decisão, então
    as configurações salvas antes continuam valendo, sem migração (`withSavedModality`).
  - Regras puras em `src/features/ai/model-modality.ts` (`modalityOf`, `isDecisionChoice`, `primaryModalityAllowed`,
    `normalizeModality`: com decisão, limpa variante, agente, temperatura e máximo de tokens) e conferência ao salvar
    em `src/features/ai/server/decision-catalog.ts`, que consulta o catálogo da modalidade escolhida. O Sentinela usa os
    mesmos módulos.
  - O seletor é o `ProviderModelCard` com `modalities`: selo "Decisão" na lista; trocar de provedor limpa o modelo e
    redefine a modalidade.
  - Consumo sem duplicar: o JEV é registrado só pela lib. Em Tags e Estimar prazos, os outros modelos de decisão também
    ganham a linha em `ai_usage_logs`, como os de texto (é dela que saem as execuções do Catalogador e do Orçamentista).
- **Uso do JEV**: `askJevSystemOne` exige contexto `tracking` (feature + referência opcional) e
  grava uma única linha em `ai_usage_logs` antes do processamento de negócio, inclusive para tags
  avulsas do portal. Registra o modelo efetivo, entrada/saída, total, duração e resultado da
  requisição; falhas de negócio posteriores não apagam o uso nem geram outra linha JEV. Falha de
  transporte sem métricas mantém tokens/custo `null`, nunca zero. Falha de telemetria é logada com
  Pino sem interromper a IA. Auditoria `UsoIA`, seguida do evento `jev-usage-updated` em `private-app`.
- **Custo JEV** (`@nandobfer/integracoes/modules/integrations/ia/ai/jev-usage`): `inputTokens × 0,042 / 1.000.000` USD (tarifa oficial
  de entrada; saída gratuita). Grava a tarifa aplicada (`inputPricePerMillionUsd`) e origem `api`;
  não arredonda por chamada nem recalcula custos antigos. Sem entrada conhecida, custo `null`;
  sem ambos os contadores, total `null`. Retenção continua em **90 dias**; a migração
  `ensure-ai-usage-indexes` garante índices, incluindo `provider + createdAt`, sem depender de autoIndex.
- Catálogo com cache de 2 min por `version` da integração (`@nandobfer/integracoes/modules/integrations/ia/ai/catalog`); `?refresh=1`
  ignora o cache. `?kind=embedding` lista os modelos de **embedding** (só Gemini — `embedContent` em
  `supportedGenerationMethods`, `listGeminiEmbeddingModels` — e OpenAI — ids com `embedding`,
  `listOpenaiEmbeddingModels`), com cache separado; outro provedor ou tipo → `422`. Usado pela "IA do
  Opex" do Engramind (`useAiModels(provider, true, "embedding")`). As URLs oficiais ficam em
  `@nandobfer/integracoes/modules/integrations/ia/ai/endpoints` (puro, reexportadas por cada provedor).
- **A chave principal do Gemini, Anthropic, OpenAI e DeepSeek pode alimentar o Engramind** (Redator e
  embedding, `modules/engramind.md`, "IA do Opex"; o Engramind aceita uma chave só, então as demais chaves
  em uso do rodízio não vão para ele): quando a chave **principal** muda (seção "Chaves de API"), o reenvio ao Engramind (`syncEngramindProviderKey`) é agendado depois da resposta. Falha no
  Engramind nunca desfaz nem bloqueia a gravação no Opex. O JEV não alimenta o Engramind. Situação do provedor: **configurado** (obrigatórios preenchidos,
  `isIntegrationConfigured`) e **conectado** (configurado + último teste verde ou amarelo).
- **Conexão confirmada na hora** (`confirmAiProviderConnection`, `@nandobfer/integracoes/modules/integrations/ia/ai/connection`,
  OPE-91): a disponibilidade das features (`availability`/`availabilityOf*`, `agenticAvailability`)
  e a validação ao salvar (`assertCatalog`, `assertAgentConfigs`) não recusam só pelo status
  gravado. Gravado conectado = segue sem rede; gravado desconectado (ex.: a verificação periódica
  falhou de passagem) = testa o provedor agora (OpenCode: `GET /api/info`; OpenCode Go: conferência da
  chave, porque a lista de modelos do Go é pública; demais: lista de modelos sem cache), com limite de 8 s. Respondeu: a ação segue e o teste completo regrava o status em
  segundo plano (um por vez por provedor). Falhou: o motivo traz a falha real (`… não está conectado
  (ECONNREFUSED): …`). Chamadas simultâneas compartilham o teste em andamento (por provedor e
  limite); depois, o sucesso vale 15 s e a falha só 1,5 s (a conexão que voltou vale logo).
- Testes de conexão (`@nandobfer/integracoes/modules/integrations/ia/features/ai/server/testers`): OpenCode = info + modelos + agentes
  (amarelo sem modelos); Gemini, Anthropic, OpenAI e DeepSeek = lista de modelos (amarelo sem
  modelos de texto); OpenCode Go = lista de modelos + conferência da chave (falha com chave recusada,
  mesmo com a lista respondendo); hub `ai` = testa cada provedor configurado
  (gravando o status de cada um) e resume (amarelo se só parte conecta; erro se nenhum).

## Chaves de API (chaveiro dos provedores, OPE-155; várias em uso, OPE-179)

Gemini, Anthropic, OpenAI, DeepSeek, OpenCode Go (desde a OPE-156), Command Code (desde a OPE-190) e JEV têm **várias chaves de API
nomeadas**, **várias em uso** (rodízio, OPE-179) e **uma principal** por provedor. Nenhum desses provedores
ficou de fora do rodízio. O OpenCode no host (`ai_opencode`) fica fora do chaveiro: ele usa a senha do
`opencode serve`, não uma chave de API.

- **Armazenamento**: no próprio documento da integração (`integration_configs`), em `apiKeys`
  (`{ id: "key_<hex>", name, secret (cifrado, secretBox), createdAt, updatedAt, createdBy }`),
  `activeApiKeyId` (a **principal**; um campo só, então nunca há duas principais) e `selectedApiKeyIds`
  (as **em uso**, com a principal). O conjunto em uso é lido sempre por `selectedApiKeysOf`
  (biblioteca `@nandobfer/integracoes/server`), normalizado: sem principal válida → nenhuma em uso ("Não
  configurado"); a principal sempre entra, mesmo fora da lista (a versão antiga, que divide o banco com
  as prévias, só grava `activeApiKeyId`); ids que não existem mais saem; sem o campo (documentos de antes
  da OPE-179), o rodízio é só a principal; ordem estável por criação. Por isso **não há migração** do
  campo: a ausência equivale ao estado anterior.
- **Resolução**: o campo privado `apiKey` dessas integrações tem `keyRing: true` no catálogo.
  `buildResolvedIntegration` resolve `values.apiKey` pela **principal** (`activeApiKeyOf`), sem ler
  `secretValues`. É ela que o Engramind e o teste do provedor (exigência de chave) usam; o "Todas" da
  assinatura do Go soma as chaves em uso (OPE-180, `getAiProviderKeyPool`). Sem principal, o segredo não existe e o provedor fica **"Não configurado"**,
  com as features que dependem dele indisponíveis. Trocar a principal muda o `version` e derruba o
  cache do catálogo.
- **Rodízio e troca de chave em falha** (`@nandobfer/integracoes/modules/integrations/ia/ai/api-keys` + puro `@nandobfer/integracoes/modules/integrations/ia/ai/key-rotation`):
  - os clientes (`gemini.ts`, `anthropic.ts`, `openai.ts`, `deepseek.ts`, `opencode-go.ts` e `jev.ts`)
    pegam a ordem das chaves em uso por `requireAiProviderKeyOrder`, que começa na próxima chave do
    rodízio (cursor por provedor, em memória do processo) e avança o cursor. Sem chave: "X sem chave de
    API ativa: cadastre e ative uma chave em Integrações › …";
  - **a unidade do rodízio é a geração (turno)**: cada `prepareModel` (streamAi, Agente Opex, motor
    Opex dos rotineiros) começa numa chave e fica com ela em todos os passos do turno; só troca se a
    chave falhar. Chamadas avulsas (JEV `systemone`, listar modelos, catálogo e conferência do Go) giram
    a cada chamada (`fetchWithKeyFailover`);
  - nas SDKs da AI SDK, `createKeyFailoverFetch` cria a SDK com o segredo da primeira chave e o `fetch`
    troca esse segredo, em todos os cabeçalhos (`Authorization: Bearer`, `x-api-key`,
    `x-goog-api-key`), pelo da chave da tentativa; no Go, `applyKey` também força o `Authorization`;
  - **falha da chave** = HTTP 401, 402, 403 ou 429 (recusada, sem saldo, limite ou cota). Com outra
    chave disponível, o corpo da resposta é descartado e a próxima chave é tentada; se todas falham, a
    feature recebe `AiProviderError` com a lista: "Todas as chaves em uso do Gemini falharam: “Pessoal”
    (HTTP 401, chave recusada), “Trabalho” (HTTP 429, limite ou cota)." Erro que não é da chave (400,
    5xx, rede, cancelamento) não troca de chave, e só se repete o pedido cujo corpo pode ser reenviado;
  - **com uma chave só em uso, nada muda**: a resposta passa intacta para a SDK (inclusive a espera
    com repetição da própria SDK em 429). Com várias, um 429 troca de chave na hora.
- **Um só caminho de gravação**: as rotas `/api/ai/providers/[provider]/keys`. O PATCH genérico de
  integrações **recusa** `secrets.apiKey` dessas integrações (400 "Gerencie as chaves deste provedor
  na lista Chaves de API"), e o card "Campos privados" não mostra o campo. O gatilho antigo de
  sincronização com o Engramind no `updateIntegration` foi removido; agora quem dispara é o serviço
  das chaves. A rota `/keys/[keyId]/activate` ("uma em uso") foi **removida** na OPE-179, substituída
  por `/selection` e `/primary`; o card era o único consumidor.
- **Regras** (`@nandobfer/integracoes/modules/integrations/ia/features/ai/server/api-keys`):
  - nome obrigatório, com no máximo 60 caracteres e único no provedor (sem diferenciar maiúsculas);
  - a **primeira** chave (ou a criada quando não há principal válida) vira principal e entra em uso; as
    demais entram fora de uso;
  - **pôr em uso** (`PATCH .../selection { selected: true }`) inclui a chave no rodízio; sem principal
    válida, ela vira a principal;
  - **tirar de uso** (`selected: false`): a principal é recusada com 409 `AI_API_KEY_PRIMARY` ("torne
    outra chave principal antes"), então o provedor configurado nunca fica sem chave em uso;
  - **tornar principal** (`POST .../primary`) grava `activeApiKeyId` e põe a chave em uso; a principal
    anterior continua em uso;
  - as gravações do rodízio são **atômicas** (`$addToSet`/`$pull` em `selectedApiKeyIds`, nunca o array
    inteiro), então cliques seguidos em chaves diferentes não se sobrescrevem; ao acrescentar, a principal
    lida entra junto (documento sem o campo). A chave que sumiu entre a leitura e a gravação responde
    404 `AI_API_KEY_NOT_FOUND`, e uma condição lida que mudou no meio (outra principal eleita) responde
    409 `AI_API_KEY_CONFLICT`, sem auditoria nem evento;
  - **Substituir segredo** mantém o id, então o consumo continua agrupado na chave;
  - remover a **principal** é recusado com 409 `AI_API_KEY_PRIMARY` enquanto houver outras chaves;
    uma chave em uso que não é a principal pode ser removida e sai do rodízio (`$pull` em
    `selectedApiKeyIds`);
  - a principal **única** pode ser removida, com confirmação que avisa que o provedor fica "Não
    configurado";
  - sem `INTEGRATIONS_ENCRYPTION_KEY` → 409.

  O segredo nunca volta: DTO `AiApiKeyDto { id, name, active (em uso), primary, createdAt, updatedAt }`,
  com a principal primeiro, depois as em uso e as demais da mais nova para a mais antiga. A auditoria
  `ChaveApiIA` registra nome, `emUso`, `principal` e "(substituído)", nunca o valor.
- **Efeitos**:
  - **principal mudou** (tornar principal, substituir o segredo dela, primeira chave, remover a única):
    limpa o cache do catálogo e os testes de conexão em memória (no OpenCode Go, também o catálogo
    próprio do Go, `clearOpencodeGoCatalogCache`); depois da resposta, testa o provedor de novo
    (`runIntegrationTest`, só quando ainda há principal) e reenvia ao Engramind
    (`syncEngramindProviderKey`). O reenvio não vale para o JEV
    (`AI_API_KEY_ENGRAMIND_PROVIDERS`/`feedsEngramind` no módulo puro `src/features/ai/api-keys.ts`),
    que não gera texto; o OpenCode Go e o Command Code alimentam só o Redator;
  - **só o rodízio mudou** (pôr/tirar de uso, substituir o segredo ou remover uma chave em uso que não
    é a principal): depois da resposta, testa o provedor de novo, sem reenviar ao Engramind.

  Todo ato publica `ai-provider-keys-updated` (`{ provider }`) em `private-app`. O hook
  `useAiApiKeysRealtime` relê a lista, o status dos provedores, os modelos, o consumo e o detalhe da
  integração.
- **Teste do provedor com várias chaves** (`checkEachKey` em `@nandobfer/integracoes/modules/integrations/ia/features/ai/server/testers`): depois
  da listagem (com rodízio), cada chave em uso é conferida isoladamente (lista de modelos com ela; no Go,
  a conferência sem gerar). Se alguma falha, o resultado é aviso (amarelo): "2 de 3 chaves aceitas;
  falhou: “X” (…)". Com uma chave só, não há conferência extra.
- **Tela**: card **Chaves de API** (`ApiKeysCard`, `src/features/ai/components/api-keys/`) na aba
  Configuração. A descrição explica o rodízio por geração e a troca em falha; em Gemini, Anthropic,
  OpenAI e DeepSeek aparece o aviso "O Engramind aceita uma só chave: ele recebe a chave principal".
  Cada chave é um card (OPE-159): clicar em qualquer ponto do card **põe ou tira a chave de uso**
  (rótulos acessíveis "Usar a chave <nome>" / "Tirar a chave <nome> de uso", `aria-pressed`, resposta
  otimista com reversão, `useToggleAiApiKey`). As chaves em uso têm o selo "Em uso", borda e barra em
  `primary`; a principal tem também o selo "Principal" (estrela) e, ao tentar tirá-la de uso ou
  removê-la com outras chaves, um toast explica a regra. Nas outras chaves, a ação "Tornar principal"
  (estrela, `useMakePrimaryAiApiKey`, otimista) aparece junto de Substituir segredo, Renomear (em linha)
  e Remover, no hover ou no foco do card. O diálogo de nova chave pede nome e segredo (campo de senha).
  Nenhum `<form>` próprio: a página já é um formulário. O card e o campo de renomear são compartilhados
  com a aba Contas do OpenCode (`ActiveItemRow` e `InlineRenameField` em `src/components/list/`).
- **Card `ActiveItemRow`** (compartilhado, OPE-159): um `<button>` real cobre o card inteiro (Tab +
  Enter/Espaço nativos, `aria-label` = `activateLabel`, desabilitado com `aria-busy` enquanto a
  ativação está pendente); nome e sublabel ficam acima dele sem capturar clique. As ações ficam numa
  camada acima, sem botão dentro de botão, com `stopPropagation`: ocultas por opacidade, mas no DOM,
  aparecem com `group-hover`/`group-focus-within` e ficam sempre visíveis em telas sem hover. Sem
  `onDeactivate`, o item em uso não tem o botão (contas do OpenCode, uma em uso); com `onDeactivate`
  (chaves de API, OPE-179), o card em uso também é clicável e o clique o tira de uso
  (`deactivateLabel`, `aria-pressed`). O modo de renomear não tem o botão. O selo "Em uso" fica logo à
  direita do nome (o nome trunca; o selo, compacto, não encolhe), na mesma linha de altura fixa (`h-5`),
  para não deixar vazio à direita com as ações ocultas nem mudar a altura do card. O skeleton das listas
  usa `ACTIVE_ITEM_ROW_SKELETON_CLASS`, a mesma altura do card.
- **Migração** `migrate-ai-provider-api-keys`: a API key única de cada provedor vira a chave
  "**Chave principal**", já em uso (a caixa cifrada é reaproveitada). A migração **só copia**: o
  `secretValues.apiKey` legado fica intacto e é ignorado pelo código novo, porque as prévias usam o
  mesmo banco da produção e apagá-lo derrubaria a produção antiga. A remoção do legado fica para uma
  limpeza futura. É idempotente: só altera o documento que ainda não tem `apiKeys`. A lista de
  integrações vem do catálogo (`KEY_RING_INTEGRATION_IDS`), então o OpenCode Go entrou sozinho na
  OPE-156: no primeiro boot depois do deploy, a chave única dele vira "Chave principal" em uso. As
  migrações rodam no `dbConnect()` antes de qualquer leitura de integração, então o Go não passa por
  uma janela "Não configurado" (não há leitura da chave legada como reserva: removida a única chave, o
  provedor fica sem chave). Se a chave do Go for trocada na versão antiga depois que uma prévia já
  rodou a migração, o chaveiro fica com a cópia anterior: use "Substituir segredo". A OPE-179 não
  alterou a migração: `selectedApiKeyIds` ausente já equivale a "só a principal em uso".
- **Consumo por chave**: a geração atribui o consumo à chave **que respondeu** (`PreparedModel.apiKeyId`,
  getter lido no momento do registro; `null` no OpenCode). Com troca de chave no meio do turno, o
  consumo do turno inteiro vai para a chave final. O valor é gravado em `apiKeyId` de
  `ai_consumption_logs` (`streamAi`, Agente Opex, motor Opex dos rotineiros) e de `ai_usage_logs` (JEV:
  a chave que respondeu ou, se todas falharam, a última tentada). Registros antigos não têm o campo e
  aparecem como **sem chave identificada**. O filtro "Chave de API" da aba Consumo marca "(em uso)" em
  todas as chaves do rodízio.

### Plano de cobrança da chave (OPE-203)

Cada chave de Gemini, Anthropic, OpenAI, DeepSeek, OpenCode Go e Command Code (`AI_BILLING_PROVIDER_IDS`; o JEV
fica fora) tem uma **modalidade**, que define o **custo efetivo** das chamadas que ela atender (por enquanto, só o
motor Opex dos agentes rotineiros — `modules/routine-agents.md`, "Custos"):

- **Pago por uso** (padrão; chave sem plano salvo): efetivo = custo de tabela.
- **Assinatura**: mensalidade, moeda (USD/BRL), dia de renovação (1–31; 31 vira o último dia nos meses curtos) e
  IOF/spread opcional (%), somado à mensalidade. Rateio **diário sobre o uso total da assinatura**: cota do dia =
  mensalidade com IOF ÷ dias do ciclo; cada passo recebe cota × min(1, uso do passo ÷ uso total do dia). O uso total
  vem da API de cota gravada por dia (`ai_subscription_days`, rotina `ai-subscription-days`; Go: custo do dia no
  Console, comparado ao `allowance` do passo; Command Code: créditos do pool do dia, comparados ao custo de tabela do
  passo). Chaves da **mesma assinatura** são detectadas pela API de cota (Go: mesmo ciclo e limites no Console;
  Command Code: mesma conta) e compartilham o total — a mensalidade conta uma vez. Sem API de cota (Gemini,
  Anthropic, OpenAI, DeepSeek) cada chave é a própria assinatura e o Opex carrega a cota do dia inteira (dividida
  entre os passos dos rotineiros do dia). Dia sem o total da API → efetivo do dia **Parcial**, com o motivo. O uso
  extra cobrado à parte (`usage.cost` do Go) soma ao efetivo. Dias sem uso nenhum são **ociosidade**: aparecem no
  item da chave ("Ciclo atual: N dia(s) sem uso, ociosidade de …") e não são atribuídos a nenhum agente.
- **Créditos**: valor de face (US$), valor pago (0 = concedidos) e a moeda, início (vazio = a data em que o plano de
  créditos foi salvo pela primeira vez; editar validade ou "esgotado em" não muda esse início, só trocar de modalidade), validade e "esgotado em" opcional. Efetivo = tabela × (pago ÷ face; pago em R$ convertido pela PTAX do
  início). Os créditos se esgotam quando o custo de tabela somado do Opex desde o início passa do valor de face (o
  passo que cruza ainda é coberto) ou na data manual. Fora da validade, antes do início ou esgotados → custo de
  tabela (pago por uso), com aviso na tela e no item da chave ("Opex já usou US$ X de US$ Y").

Gravação: `PATCH /api/ai/providers/[provider]/keys/[keyId]/billing` (`updateAiKeyBilling` em
`@nandobfer/integracoes/modules/integrations/ia/features/ai/server/api-keys`, o único caminho de gravação do chaveiro), schema Zod único (`aiKeyBillingSchema`,
`@nandobfer/integracoes/modules/integrations/ia/features/ai-billing/schemas`) na API e no formulário, gravado em `apiKeys[i].billing` com `setAt`, auditoria
`ChaveApiIA` com o plano antes/depois (nunca o segredo) e o evento `ai-provider-keys-updated`. O plano não muda a
chave em uso (nada de reteste nem cache limpo). O DTO traz `billing` (sem `setAt`) e `billingNotices`
(`server/key-notices.ts`; falha na leitura dos avisos não derruba a lista). Tela: ação **Plano de cobrança** (ícone de
recibo) em cada chave abre o `ApiKeyBillingDialog` (abas Pago por uso | Assinatura | Créditos com `OptionTabs`, troca
animada, campos em `FORM_GRID`); o item mostra o resumo do plano e os avisos. Alterar o plano recalcula o efetivo; o
custo de tabela gravado nos passos não muda.

### Custo de tabela (OPE-203, `@nandobfer/integracoes/modules/integrations/ia/ai/pricing/`)

Quanto a chamada custaria paga por uso, em US$ por 1M de tokens; desconhecido é `null` (nunca zero):

- **DeepSeek** (`deepseek.ts`): tabela oficial conferida em api-docs.deepseek.com/quick_start/pricing (26/11/2026) —
  `deepseek-flash` (V4.1 Flash; `deepseek-v4-flash` e `deepseek-v4-flash-vision-exp` são cobrados como ele) e
  `deepseek-v4-pro`, pico/fora de pico (o fora de pico é a metade). Pico: seg–sex, 01:00–04:00 e 06:00–10:00 UTC, pelo
  início da chamada; fins de semana e os feriados chineses do campo **"Feriados fora de pico"** da integração DeepSeek
  (uma data `AAAA-MM-DD` por linha, calendário de Pequim) são fora de pico. O campo já vem semeado com os feriados
  oficiais de 2026 e 2027 (`DEEPSEEK_DEFAULT_HOLIDAYS`, avisos do Conselho de Estado em gov.cn, sem os dias de trabalho
  compensatório) e continua editável. Sem escrita de cache cobrada à parte.
- **OpenCode Go**: o `list_cost` que a própria resposta traz (`billing.listCostUsd`).
- **Command Code** (`command-code.ts`): `pricing` do catálogo `?view=client` (`inputCost`, `outputCost`,
  `cacheReadCost`, `cacheWriteCost`, faixas `contextTiers`); exposto por `commandCodePricingCatalog` (mesmo prazo e
  cópia anterior do catálogo da geração).
- **Anthropic, OpenAI, Gemini** (`models-dev.ts`): catálogo do models.dev (`input`, `output`, `cache_read`,
  `cache_write`, faixas `tiers`/`context_over_200k`; Gemini = provedor `google`), integração **models_dev**.
- Cálculo (`compute.ts`): faixa pela entrada do passo; entrada sem cache, cache lido e escrito (sem preço próprio, o
  de entrada) e a saída total (o reasoning já está nela, sem cobrança dupla). Sem tokens informados → `null` com o motivo.
- `createStepPricer` (`server.ts`): carrega o preço uma vez por turno, com prazo próprio (8 s) e o sinal de quem pediu;
  falhou → a última cópia boa em memória e depois a do banco (`ai_price_catalogs`), com aviso no log; sem cópia →
  passos sem preço com o motivo; cancelamento propaga.

## Geração (`@nandobfer/integracoes/modules/integrations/ia/ai/stream`)

- `streamAi(request)` é o **único ponto** das features: gera em streaming e nunca lança — falhas
  viram um evento `error` final. Eventos: `delta`, `reasoning` (uma vez, ao começar a raciocinar),
  `tool` (`running`/`done`/`error`), `notice`, `done` (tokens, custo em USD do OpenCode e do OpenCode
  Go, duração) e
  `error`.
- **OpenCode**: cada chamada cria uma sessão nova (`createNewSession`), com agente, variante,
  diretório e título; formulários do agente são cancelados (`formPolicy: "cancel"`); pedido de
  aprovação de ferramenta vira `notice`. Temperatura e máximo de tokens **não** são enviados (o
  OpenCode não aceita). Falha do modelo informada só nos metadados do passo (`finish: "error"`)
  vira `error` com a mensagem do servidor. O provider é descartado (`dispose`) ao fim.
- **Gemini**: temperatura, máximo de tokens e `thinkingConfig.thinkingLevel` (variante).
- **Anthropic, OpenAI e DeepSeek**: temperatura e máximo de tokens (`supportsSampling`) e a variante
  vira a opção `reasoning` da AI SDK, que a traduz para cada provedor (thinking/effort da Anthropic,
  `reasoningEffort` da OpenAI, thinking da DeepSeek). Variante fora de `AI_REASONING_LEVELS` é
  ignorada. Na Anthropic com raciocínio ligado a temperatura não é enviada (a API recusa); nos
  modelos de raciocínio da OpenAI a AI SDK descarta o que não se aplica. Essas APIs não informam
  custo: `costUsd` fica `null` ("—").
- **OpenCode Go**: temperatura e máximo de tokens; a variante é o esforço de raciocínio **do próprio
  modelo** (lista do catálogo do Go, inclusive `none`, `xhigh` e `max`), passado pela opção `reasoning`
  da AI SDK; fora de `OPENCODE_GO_REASONING_LEVELS` é ignorada. O pedido aceita `session` (id estável
  da conversa para o `x-opencode-session` do Go e o `CommandCode-Session-Id` do Command Code); sem ele, cada geração ganha um id próprio. Custo = o
  informado pelo Go (ver "OpenCode Go"). Erros da AI SDK são classificados pelo `statusCode` (nunca
  pelo texto): 401 chave recusada, 403 acesso negado (plano ou região Global), 429 limite do plano —
  mensagens pt-BR sem a chave (`opencode-go-errors.ts`).
- Custo por passo: `prepareModel` devolve `takeStepCost(providerMetadata)` (OpenCode: metadados do
  passo; OpenCode Go: medidor da resposta; demais: `null`), usado por `streamAi`, pelo Agente Opex e
  pelo motor Opex dos rotineiros (`@nandobfer/integracoes/modules/integrations/ia/ai/provider-cost`, puro).
- `streamAi` com o JEV termina em `error` (o JEV não gera texto).
- **Modelos de decisão** (JEV incluso): não passam pelo `streamAi` (não geram texto); as features chamam `decide()`.
- Não há saída estruturada garantida pelo OpenCode: features que precisarem de JSON validam com Zod.
- **Exceção — sessões longas**: o desenvolvimento agêntico usa o cliente oficial `@opencode/client`
  (`@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client` + eventos normalizados em `opencode-events.ts`) porque precisa
  retomar a mesma sessão, trocar agente/modelo entre etapas, responder permissões e perguntas,
  interromper e executar comandos de verificação. Ver `modules/agentic-dev.md`. O **refinamento de
  tarefas** (`modules/refinement.md`) usa o mesmo cliente e o mesmo **runner genérico de turno**
  (`src/lib/ai/opencode-run.ts`, compartilhado com a mesa).
- **Trabalho em segundo plano** (OPE-216): o OpenCode do host roda na **v2.4.2** e o cliente
  `@opencode/client` do Opex também (2.4.2). Desde a v2.3 o subagente roda em segundo plano e acorda a
  sessão numa execução nova; o `runAgentTurn` só termina o turno com a sessão quieta (sem jobs em
  `experimental.job.list`, sem entrega na `session.inbox` e sem a sessão rodando), publica o evento
  `background` enquanto espera e devolve o texto da execução final; o gancho `onSegment` avisa quem
  acumula o `onText`. O Parar cancela os jobs (`experimental.job.cancel`). Vale para todos os consumidores
  do runner; detalhes em `modules/agentic-dev.md`, "Subagentes e trabalho em segundo plano".
- **Medição de consumo** (`@nandobfer/integracoes/modules/integrations/ia/ai/consumption`, coleção `ai_consumption_logs`): uma linha por
  etapa/geração, prospectiva e **separada** dos acumuladores das features (`ai_usage_logs`), das
  mesas (`agentic_workbenches.usage`/`time_logs`) e dos refinamentos (`task_refinements.usage`) —
  nunca soma duas vezes o mesmo gasto. `streamAi` registra no `done` quando recebe
  `consumption: { origin, subject }`; o runner genérico de sessão (`opencode-run.ts`) registra a cada
  `session.step.ended`, com `dedupKey` estável (`session:{origem}:{execução}:{stepId}`) — reconexão
  não duplica. Métricas ausentes ficam `null`. Falha de telemetria não interrompe a geração. Publica
  `ai-consumption-updated` em `private-app`. A medição começou com o painel: o histórico anterior não
  é somado (decisão "precisão daqui em diante"). O registro aceita `billing` (`source`, `allowanceUsd`,
  `listCostUsd`, só o OpenCode Go; `null` nos demais). O Agente Opex grava o custo do turno quando o
  provedor informa (antes, sempre `null`). `listCost` (custo de tabela com origem e preço congelados, OPE-203)
  continua sendo medido pelo motor Opex dos rotineiros. `costUsd` não muda de significado.
- **Tokens detalhados (OPE-205)**: todas as origens de consumo gravam `tokenDetails` (`noCache`, `cacheRead`,
  `cacheWrite`, `output`, `reasoning`) usando `pricing/usage.ts`. Pela SDK `ai` v7, os detalhes vêm de
  `inputTokenDetails` e `outputTokenDetails`: por passo no Secretário e no motor Opex dos rotineiros; pelo
  `finish.totalUsage` em `streamAi` e no turno do Agente Opex (inclui o chat dos rotineiros). O total da SDK
  soma os detalhes disponíveis, que podem ser parciais se algum passo não os informar. Nas sessões OpenCode,
  a fonte é `session.step.ended`: `tokens.input` é entrada sem cache, `tokens.cache.read/write` são separados
  e `tokens.reasoning` compõe a saída total detalhada; o cache só é gravado com o lido e o escrito
  informados (com um deles faltando, os dois ficam `null`, porque a entrada total seria desconhecida). Os totais antigos continuam como antes, inclusive
  `inputTokens` sem cache no OpenCode de sessão. Detalhe ausente é `null`; zero explícito é preservado,
  inclusive quando o servidor OpenCode já converteu ausência em zero. Não há estimativa de tokens históricos.

## Leitura do JSON das respostas dos modelos (`src/lib/ai/model-json.ts`, OPE-239)

Módulo puro e único ponto para tirar um objeto JSON do texto de um modelo. Ele varre o texto e procura objetos
`{…}` com chaves balanceadas, contando chaves **só fora das strings** (respeita `\"`, `\\` e escapes encadeados).
Com isso lê o JSON puro, dentro de cerca ```json (3 ou 4 crases), com texto antes ou depois (ex.: a marcação de
mensagem do Magic Context) e com cercas de código, chaves soltas e aspas **dentro das strings**.

- Um objeto que fecha e passa no `JSON.parse` vira candidato, e a varredura segue depois dele (os objetos internos
  não contam). Um trecho que não fecha ou não passa conta como inválido, e a varredura segue no `{` seguinte.
- `from: "first"`: primeiro objeto de nível superior (Sentinela, Orçamentos, Serviços, Tags, provisionamento dos
  rotineiros). `from: "last"`: último objeto, o bloco final da resposta (`extractJsonBlock` de
  `agentic/prompts.ts`: workflow da mesa, Adversário, revisão de PR, descritivo de plugin, Mentor).
- `extractModelJson` devolve o valor, `extractModelJsonText` o trecho cru e `parseModelJson(text, schema)` o primeiro
  candidato que valida no schema ou o diagnóstico: `no-json` (nenhum objeto), `invalid-json` (só trechos inválidos;
  inclui o JSON truncado, mesmo que itens internos completos sejam lidos) e `schema` (JSON lido fora do formato).
  O diagnóstico traz só contagens e `caminho:código` do Zod, nunca o texto nem valores; os rótulos pt-BR ficam em
  `MODEL_JSON_PROBLEM_LABELS`.
- **Regra:** extrator novo usa este módulo. Nunca quebre o texto em ``` nem pegue "do primeiro `{` ao último `}`"
  de um pedaço: as respostas citam código dentro das strings. Os extratores que já leem o objeto externo inteiro
  (`outerJson`, `writerJson`, `architect-agent/parse.ts`, `opex-agent/title.ts`) ficaram como estavam (D2).

## OpenCode Go (`opencode-go`, OPE-154)

- **O que é**: gateway de inferência da assinatura OpenCode Go. O Opex chama a API do gateway com a
  chave `oc_sk_…` (pessoal, do orçamento do membro — não é token de sistema do Opex) e **nunca** abre
  sessão do OpenCode no host. Gera texto e serve de modelo ao Agente Opex e ao motor Opex dos
  rotineiros (aceita as ferramentas do app); **não** é oferecido como sessão de agente
  (`supportsAgent: false`) nem nas features exclusivas do OpenCode de sessão.
- **Integração** `ai_opencode_go` (filha de `ai_providers`, `/integracoes/provedores-ia/opencode-go`): só o segredo
  `apiKey` (sem `env`), gerenciado pelo chaveiro desde a OPE-156 (card **Chaves de API**, várias em uso
  com rodízio desde a OPE-179; ver "Chaves de API"); abas Configuração, Modelos e Consumo. Listagem de
  modelos, conferência da chave e geração usam as **chaves em uso** com rodízio e troca em falha
  (`requireAiProviderKeyOrder`, `fetchWithKeyFailover`, `createKeyFailoverFetch` com `applyKey` para o
  `Authorization`). Sem chave: `AiProviderError` "OpenCode Go sem chave de API ativa: cadastre e ative
  uma chave em Integrações › …" antes de qualquer chamada. `createOpencodeGoModel` devolve
  `currentKeyId()` (a chave que respondeu), e `prepareModel` o expõe como `apiKeyId`: o consumo do Go é
  atribuído à chave.
- **Endpoints** (`@nandobfer/integracoes/modules/integrations/ia/ai/endpoints`): base `https://opencode.ai/inference/go`; Chat Completions
  e Responses em `/openai/v1`, Messages em `/anthropic/v1`, Generate Content em `/google/v1beta`.
  Toda requisição leva `Authorization: Bearer <chave>`, `x-opencode-session` (obrigatório: sem ele o Go
  responde `400 MissingSessionID`) e o `User-Agent` próprio `OPENCODE_GO_USER_AGENT` (exigência do Go
  para clientes de terceiros). Ids de sessão: `opex-agent-<sessão>` (Agente Opex),
  `opex-routine-<execução>` (rotineiros) e `opex-<uuid>` por geração nas demais features.
- **Cota mensal por modelo** (OPE-167): o catálogo traz `go.monthly_usage.<plano>` (US$ por mês, ex.:
  `deepseek-v4.1-flash` = 100 no `go`); `opencodeGoMonthlyAllowances` (puro) e `opencodeGoAllowances(plano)`
  (cache do catálogo) dão a tabela que a série diária da assinatura usa. Gratuitos vêm `null`.
- **Modelos** (`GET /openai/v1/models`, público; `opencode-go-models.ts`, puro): entram **todos** os
  modelos de texto (`type: "chat"`) de qualquer das quatro APIs (decisão do dono: não excluir modelo
  utilizável). Cada modelo é chamado pela API que o catálogo declara, com a SDK correspondente
  (`chat-completions` → `@ai-sdk/openai-compatible`, que lê o `reasoning_content`; `responses` →
  `@ai-sdk/openai`; `messages` → `@ai-sdk/anthropic`; `generate-content` → `@ai-sdk/google`); base
  declarada fora do gateway é ignorada (a chave nunca vai a outro host). Na geração, a consulta ao
  catálogo (cache de 2 min) recebe o cancelamento de quem pediu e um limite próprio de 5 s
  (`OPENCODE_GO_CATALOG_TIMEOUT_MS`); se falhar, usa o último catálogo lido (mesmo vencido) com aviso no
  log, e só sem nenhum catálogo — ou com o modelo fora dele — vai por Chat Completions, também com aviso.
  O mesmo vale para os tipos de entrada usados nos arquivos do Agente Opex. DTO: variantes = esforços do modelo, `group` = dono do `canonical_id`,
  contexto, `inputModalities` e `free` (sufixo `-free` ou preço 0 — mostrados com o selo "grátis";
  podem ser bloqueados fora do OpenCode). Um 403 num modelo `*-free` tem mensagem própria ("modelos
  gratuitos podem funcionar só dentro do OpenCode; escolha um modelo pago do plano Go"), em vez da
  dica de plano e região Global dos demais.
- **Conferência da chave** (`verifyOpencodeGoKey`): como a lista é pública, o teste e a conexão na hora
  fazem `POST /chat/completions` com o modelo inexistente `__opex_probe__` — 401 = chave recusada,
  400 "Model is unavailable" = chave aceita, sem gerar nada nem consumir a cota.
- **Custo** (decisão do dono): `costUsd = usage.cost + usage.opencode.allowance` — o cobrado em
  dinheiro (Extra Usage) mais o descontado da cota da assinatura. `billing` guarda `billing_source`,
  `allowance` e `list_cost` (preço de tabela). O `fetch` das SDKs lê o corpo em trânsito
  (SSE ou JSON) sem alterá-lo (`createOpencodeGoCostScanner`) e acumula por resposta; cada passo lê e
  zera o acumulado. A aba Consumo do Go mostra a coluna **Custo (USD)** (`USAGE_PROVIDERS_WITH_COST`).
- **Debug** da integração: requisições e respostas no canal da integração, cabeçalhos mascarados e
  **corpo omitido** (os prompts não vão ao debug).
- **Limites e exigências do Go**: limites em dólar por modelo (ex.: DeepSeek V4.1 Flash: US$ 100/mês;
  5 h = 20%, semana = 50%) com Extra Usage opcional; DeepSeek V4.1 Flash e V4 Pro exigem a região
  **Global** em Settings › Privacy; o Go monitora abuso e espera tráfego de agente de código — uso em
  lote (resumos, tags) fica a critério do dono. Cota esgotada (429) só é classificada e informada; o
  fallback entre modelos continua com as features que já o têm.
- **Corrente de fallback por feature (OPE-181)**: todo turno do OpenCode por sessão (mesa, fork, Agente
  Adversário, Arquiteto com OpenCode, Revisor de PR, Refinador, rotineiros no motor OpenCode e Maddox)
  desiste do `retry-after` longo por cota (`DEFAULT_PROVIDER_LIMIT_POLICY`, padrão do `runAgentTurn`) e
  segue a lista de **modelos de fallback** da própria configuração (`@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks`,
  `FallbackModelsField`; ver `modules/agentic-dev.md`, "Modelos de fallback"). **Ficam fora**, por
  decisão registrada: as features one-shot pelo `streamAi` (Resumos de tarefas, Tags de tarefas, Prévia de
  orçamento, Estimar horas e Descritivo de versão de plugin) — chamada única, sem sessão nem novas
  tentativas agendadas pelo OpenCode; a cota volta como erro imediato do SDK, com a mensagem do provedor
  (`describeAiError`) —; o Arquiteto com provedor direto; o subagente de título do Maddox; e o
  provisionamento dos rotineiros (configuração própria, chamada única).
- **Fallbacks de vários provedores (OPE-246)**: o `FallbackModelsField` da lib edita só listas de **um**
  catálogo (o do OpenCode). Lista em `provedor/modelo` (hoje o Agente Sentinela) usa o
  `ProviderFallbackModelsField` (`src/features/ai/components/shared/`): "Adicionar fallback" abre provedor
  (`AiProviderTabs`, só os `allowed`) → modelo (`ModelPickerField`) → variante → Adicionar (abas com os conectados
  primeiro e foco na primeira habilitada); as linhas editam modelo/variante no catálogo do provedor delas e
  "Trocar" reabre o fluxo para mudar também o provedor na mesma posição (`applyFallbackChoice`,
  `src/features/ai/fallback-draft.ts`), com arrastar, remover, limite `MAX_MODEL_FALLBACKS` e o
  aviso de igual ao principal/repetido (`fallbackIssue`). Separar/juntar `provedor/modelo` (primeiro `/`) fica em
  `src/features/ai/model-ref.ts`.
- **Engramind**: o Go pode ser a fonte do Redator (o Engramind ≥ 0.15.0 envia o `x-opencode-session`) e do
  curador da migração; nunca do embedding.

## Command Code (`command-code`, OPE-190)

- **O que é**: a Provider API do Command Code (Claude, GPT, Gemini e modelos abertos numa API só). A chave é a do
  Studio do Command Code, a mesma que autentica a CLI; todos os planos têm acesso, **menos o Go ($1)**, que recebe
  `403 upgrade_required`. Gera texto e serve de modelo ao Agente Opex e ao motor Opex dos rotineiros (aceita as
  ferramentas do app); **não** é sessão de agente (`supportsAgent: false`).
- **Fora da mesa do desenvolvimento agêntico** (decisão do dono no planejamento de 24/11/2026): planejador,
  implementação, build, PR e fork rodam só em sessão do OpenCode no host. Para a mesa usar o Command Code, ele teria
  de ser configurado como provedor dentro do OpenCode do host (a chave sairia do Opex); fica para outra tarefa.
- **Integração** `ai_command_code` (filha de `ai_providers`, `/integracoes/provedores-ia/command-code`): só o segredo `apiKey` no
  chaveiro (`keyRing: true`, sem `env`); abas Configuração, Modelos e Consumo. Pode ser a
  fonte do Redator do Engramind (`AI_API_KEY_ENGRAMIND_PROVIDERS`), nunca do embedding.
- **Endpoints** (`@nandobfer/integracoes/modules/integrations/ia/ai/endpoints`): base `https://api.commandcode.ai/provider/v1` com `POST
  /chat/completions`, `/responses` e `/messages`; toda chamada leva `Authorization: Bearer <chave>` e o
  `User-Agent` `COMMAND_CODE_USER_AGENT`. Mandar um modelo para o endpoint errado dá 400.
- **Sessão obrigatória** (lib `v0.29.4`): toda geração e o teste de chave levam `CommandCode-Session-Id`, um valor
  estável por conversa. Sem ele, os planos GOAT, Pro e Max recebem `400 session_id_required` desde 23/12/2026 às 23:59
  UTC. O valor é o `session` do pedido (o mesmo do `x-opencode-session` do Go); ausente, um id novo por geração. O
  OpenCode do host não precisa de ajuste: já manda `x-session-id`, que a API aceita.
- **Catálogo** (`command-code-models.ts`, puro): `GET /models` (rotas por modelo, `supported_endpoints`) e `GET
  /models?view=client` (grupo, `inputModalities`, `reasoningEfforts`, preços), **públicos**, unidos pelo id, com
  cache de 2 min. Sem a visão de cliente, lista só pelas rotas (aviso no log). Rota de cada modelo pela preferência
  Chat Completions → Responses → Messages (`@ai-sdk/openai-compatible`, `@ai-sdk/openai` Responses, `@ai-sdk/anthropic`);
  a base é **sempre** a oficial (a chave nunca vai a outro host). Sem catálogo (nem cópia anterior), o prefixo
  `claude-` vai por Messages e o resto por Chat Completions, com aviso. Modelo que não atende nenhuma das três APIs
  (o `typesafe/jev`, só em `/systemone`) fica fora; nenhum outro é excluído. DTO: variantes = esforços do modelo
  aceitos pela AI SDK (`AI_SDK_REASONING_LEVELS`, `@nandobfer/integracoes/modules/integrations/ia/ai/reasoning-levels`, compartilhado com o Go), `group`,
  contexto, tipos de entrada (arquivos do Agente Opex por modelo, `modelFileKinds`) e `free` (preço 0).
- **Conferência da chave** (`verifyCommandCodeKey`): o catálogo é público, então o teste e a conexão na hora fazem
  `POST /chat/completions` com o modelo inexistente `__opex_probe__` — 401 = chave recusada; 403 com
  `upgrade_required` = plano sem API; 5xx = falha; outra resposta = chave aceita, sem gerar nada.
- **Erros** (`command-code-errors.ts`, pelo `statusCode`): 401 chave recusada, 402 sem créditos, 403 plano sem API
  (`upgrade_required`) ou modelo acima do plano, 429 limite da janela de 5h ou semanal (créditos extras liberam).
- **Custo `null`** (decisão do dono): as respostas não trazem custo nem cabeçalho de custo, então a aba Consumo do
  Opex mostra só tokens (sem a coluna Custo). O valor do ciclo vem da assinatura (`modules/opencode-quota.md`,
  "Assinatura Command Code").
- **Rodízio**: como os demais (`requireAiProviderKeyOrder`, `createKeyFailoverFetch` com `applyKey` forçando o
  Bearer); `PreparedModel.apiKeyId` = a chave que respondeu.

## Páginas `/integracoes/provedores-ia` e `/integracoes/ia`

- `ai_providers` ("Provedores de IA") e `ai` ("Agentes") são os hubs (OPE-230); `ai_opencode`, `ai_gemini`,
  `ai_anthropic`, `ai_openai`, `ai_deepseek`, `ai_opencode_go`, `ai_command_code`, `ai_jev`, `ai_vercel_gateway` e os
  `ai_custom_<slug>` são **filhas** de `ai_providers`: ficam fora da lista de `/integracoes` e têm página em
  `/integracoes/provedores-ia/<provedor>`. Tudo é atendido pela página catch-all
  `app/(app)/integracoes/[[...slug]]/page.tsx` (registro da central: provedor desconhecido = 404; `/integracoes/<id>`
  e os caminhos legados redirecionam, mantendo a query). O voltar da página do provedor leva a "Provedores de IA".
- "Provedores de IA" (`?aba=`, `AiProvidersHubForm`): aba **Provedores** (padrão) com a lista (status, "Não
  configurado", Testar, link para a página e **Adicionar provedor customizado**, sem card Geral; as integrações
  hospedadas não entram na lista) e as abas **Cotação do dólar** e **Preços de modelos** (OPE-263), cada uma com o
  editor da integração hospedada (`HostedIntegrationPanel`: resumo com status e "Testar conexão", Documentação da API
  com o explorador, campo público, Desfazer/Salvar). Trocar de aba com alterações pede descarte; com uma gravação em
  andamento, a troca (e um descarte já aberto) espera ela terminar ("Aguarde o salvamento terminar para trocar de aba."). Nessas abas o botão de
  logs do título mostra os logs da integração da aba ("Logs · <nome>", coluna ao lado no `xl`, janela abaixo).
- "Agentes" (`?aba=`, `AiEditorForm`): **uma aba por agente** (a primeira, Opex, é a padrão) e o atalho "Provedores de
  IA"; `?aba=provedores` leva a `/integracoes/provedores-ia`. As abas seguem a ordem do fluxo de
  trabalho e com o nome **sem a palavra "Agente"** — a mesma ordem, os mesmos nomes e os mesmos ícones
  da categoria **Agentes** da sidebar, todos do catálogo `AGENT_CATALOG`
  (`src/features/agent-metrics/catalog.ts`; lista das abas em `src/features/ai/tabs.ts`, OPE-122):

  | Aba | Id (`?aba=`) | Conteúdo |
  |---|---|---|
  | Opex | `agente-opex` | Assistente por chat com ferramentas do app — `modules/opex-agent.md` |
  | Maddox | `agente-maddox` | Agente de chat sobre o OpenCode — `modules/maddox-agent.md` |
  | Orçamentista | `orcamentista` | Seções **Orçamentos** (prévia do portal) e **Estimar prazos** |
  | Catalogador | `catalogador` | Seções **Resumos de tarefas**, **Tags de tarefas** e **Descritivo de versão de plugin** (OPE-172) |
  | Refinador | `refinar-tarefa` | Refinar tarefa (texto ou skill) — `modules/refinement.md` |
  | Desenvolvedor | `desenvolvimento-agentico` | Ícone `</>` (`CodeXml`); abas internas **Agentes** (agentes padrão e colunas globais, OPE-79) e **Centrais de desenvolvimento** (`abaAgentic`; centrais em `/integracoes/ia/centrais/[id]`) — `modules/agentic-dev.md` |
  | Arquiteto | `agente-arquiteto` | Diagrama do plano aprovado (ícone `Network`) — `modules/architect-agent.md` |
  | Sentinela | `agente-sentinela` | Agente Sentinela (ícone `ShieldCheck`, OPE-232; seções da OPE-248): Geral (ativação e instruções gerais), Triagem do plano e Conferência de desvios (cada uma com liga/desliga, limiar, redator, quem dá a nota — modelo de decisão (JEV, Gemini, OpenAI, Vercel AI Gateway; OPE-268) ou de texto —, cada um com os "Modelos de fallback" do `ProviderFallbackModelsField` (provedor → modelo → variante, OPE-246), de qualquer provedor aceito na parte em `provedor/modelo` (D12), tempo e instruções próprias), Padrão das centrais e Calibração — `modules/sentinel-agent.md` |
  | Adversário | `agente-adversario` | Revisor da implementação (ícone `Swords`) — `modules/adversarial-agent.md` |
  | Revisor | `revisao-pr` | Só a configuração; as revisões ficam em `/agente-revisor` — `modules/pr-review.md` |
  | Mentor | `agente-mentor` | Lições das mesas que viram memórias (ícone `GraduationCap`) — `modules/adversarial-agent.md`, "Agente Mentor" |
  | Prognóstico | `agente-prognostico` | Diagnóstico das entregas de um épico (ícone `Stethoscope`, OPE-277): motor, instruções, limites, teto em dólares e leitura do código publicado — `modules/prognostic-agent.md` |
  | Rotineiros | `rotineiros` | Agentes rotineiros (ícone `Repeat`): lista, editor (`?agente=<id>`/`novo`) e o modelo do subagente de provisionamento — `modules/routine-agents.md` |
  | Bootstrap | `agente-bootstrap` | Agente de Bootstrap (ícone `Rocket`, OPE-215): só a aba, **fora** do `AGENT_CATALOG` (sem item na sidebar nem página `/agente-*`); seções Configuração, Skills, Catálogo de tecnologias e Histórico; assistente em `/integracoes/ia/bootstraps/novo` e `/integracoes/ia/bootstraps/[id]` — `modules/project-bootstrap.md` |

  O `ProviderModelCard` compartilhado aceita `names` (caminhos aninhados, ex.: `opex.model` nos
  agentes rotineiros), `hideAgent` e `idPrefix`; sem eles, usa os campos `provider/model/agent/variant`.

  O título das memórias é gerado pelo Redator do Engramind (não há aba própria). Cada página de agente
  (`/agente-<nome>`, `modules/agent-metrics.md`) tem o botão **Configurar**, que leva à aba acima.
- **Abas fundidas** (Orçamentista e Catalogador): uma seção por feature (`MergedFeaturesTab`,
  `src/features/ai/components/shared/`), cada uma com a **própria configuração** (ativar, provedor,
  modelo, instruções e opções) e o mesmo comportamento de antes. A aba tem **um rodapé único**:
  **Salvar** grava em sequência só as seções alteradas (ou ainda sem configuração salva) e, se uma
  falhar, avisa por toast qual não foi salva (e quais foram); **Desfazer** volta todas; trocar de aba
  com qualquer seção alterada pede descarte. Cada seção é um formulário próprio
  (`BudgetPreviewSection`, `EstimateHoursSection`, `TaskSummarySection`, `TaskTagsSection`) ligado ao
  rodapé por `useFeatureSection` (estado + `save()`/`undo()`).
- **Links antigos** (`AI_TAB_ALIASES`, `useIntegrationTab(..., aliases)`): `?aba=orcamentos` e
  `?aba=estimar-prazos` abrem **Orçamentista**; `?aba=resumos-tarefas` e `?aba=tags-tarefas` abrem
  **Catalogador** — a URL vira a canônica com `?secao=<feature>` e a página rola até a seção;
  `?aba=entender-tarefas` (feature removida) e qualquer id desconhecido abrem a primeira aba (**Opex**), sem erro.
- Página do provedor (`AiProviderEditorForm`, `?aba=`): abas **Configuração** (campos, segredos,
  o card **Chaves de API** nos provedores por API key e ações de salvar), **Controles** (só OpenCode: serviço, logs e backups — `modules/opencode-resources.md`),
  **Modelos** (card Modelos disponíveis: somente leitura, busca fuse.js, lista
  virtualizada, Atualizar ignora o cache; com alterações não salvas, pede para salvar), **Contas**
  (só OpenCode; seção abaixo), **Skills**, **Agentes**, **Comandos**, **Plugins** e **MCPs** (só
  OpenCode — `modules/opencode-resources.md`) e **Consumo** (todos os provedores: OpenCode por
  origem, JEV por feature e Gemini, Anthropic, OpenAI, DeepSeek, OpenCode Go e Command Code por recurso). Trocar de aba com
  alterações pede descarte.
- **Seletor de provedor** das features de texto (`ProviderModelCard`, `OptionTabs` que quebra linha):
  OpenCode, Gemini, Anthropic, OpenAI, DeepSeek, OpenCode Go, Command Code, Vercel AI Gateway e os customizados (mais o
  JEV em Tags e Estimar prazos); um customizado excluído aparece como "Provedor removido" (D4); só os
  conectados podem ser escolhidos. Agente Refinador, Agente Revisor e Agente Desenvolvedor são
  exclusivos do OpenCode.
- **Campos de modelo compartilhados** (`@nandobfer/integracoes/modules/integrations/ia/features/ai/components/ModelFields`):
  `ModelPickerField` (busca do modelo com `ModelOption` — nome, id e selo "grátis" —, modelo salvo
  mostrado mesmo fora da lista e erro ao listar) e `VariantSelectField` ("Padrão do modelo" ou uma
  variante). Usados por `ProviderModelCard`, `OpexModelCard` (Agente Opex) e `MentorModelFields`
  (Agente Mentor): mudança no seletor de modelo se faz só ali.
- Em `/integracoes/provedores-ia/jev`, o card **Consumo do JEV** mostra tokens totais, entrada/saída conhecidos,
  custo acumulado USD (4–9 casas decimais), chamadas e falhas de requisição. Abaixo dos cards há uma
  **tabela por recurso** (feature de IA que consumiu o JEV: "Tags de tarefas", "Estimar prazos"…)
  com chamadas, entrada, saída, total e custo, mais a linha **Total** — as colunas seguem a tabela do
  OpenCode (`UsageBreakdownTable`), com métricas ausentes como `—` e tokens abreviados (ver
  "Formatação do consumo"). A linha Total usa os mesmos
  totais do servidor, então não diverge dos cards quando um recurso não informa a métrica. Filtro na URL
  (`usageFrom`/`usageTo`) com `PresetDateRangeFilter`: padrão **Último mês** (um mês atrás até hoje),
  atalhos Hoje/Última semana/Último mês e intervalo personalizado. As datas são convertidas do
  fuso do navegador para ISO, incluindo o dia final inteiro. Limpar consulta todos os logs retidos.
  Agregação no servidor, cache TanStack Query e atualização Pusher (inclusive ao reassinar após
  reconexão); ação Atualizar disponível sem tempo real. Métricas desconhecidas são sinalizadas,
  somas parciais não são apresentadas como medição completa. A tela informa a retenção de 90 dias.
- Em `/integracoes/provedores-ia/opencode`, a aba **Consumo** mostra o card **Consumo do OpenCode**: uma
  **tabela por origem** (cada feature de IA, refinamento e mesa de desenvolvimento) com chamadas,
  tokens de entrada/saída/total e custo em USD, mais a linha **Total**. Mesmo filtro de período do
  JEV (`usageFrom`/`usageTo`, padrão Último mês). Métricas ausentes aparecem como `—` (nunca zero).
  O painel informa desde quando há medição e que o uso anterior não é somado (ver "Medição de
  consumo"). O card é o `ProviderUsageCard`, compartilhado com os provedores diretos
  (`useUsageRange` + `useProviderUsage` + `UsageRefreshButton`).
- Em `/integracoes/provedores-ia/gemini`, `/integracoes/provedores-ia/anthropic`, `/integracoes/provedores-ia/openai` e
  `/integracoes/provedores-ia/deepseek`, a aba **Consumo** usa o mesmo `ProviderUsageCard`: uma **tabela por
  recurso** (feature de IA ou agente que consumiu o provedor, ex.: "Agente Opex", "Resumos de
  tarefas", "Orçamentos") com chamadas, entrada, saída e total, mais a linha **Total**. Essas APIs
  não informam custo por requisição (`costUsd` fica `null`), então a coluna **Custo (USD) não
  aparece** e a tela mostra só tokens; a ausência de custo também não entra no aviso de totais
  parciais. Entrada ou saída informadas só em parte dos registros do período aparecem como soma dos
  conhecidos e entram no aviso ("N sem tokens de entrada/saída"), nunca como medição completa.
  Mesmo filtro de período, agregado no servidor em `GET /api/ai/providers/[provider]/usage` (só os
  quatro provedores diretos; OpenCode e JEV têm rotas próprias). O painel informa desde quando há
  medição do provedor. Em `/integracoes/provedores-ia/opencode-go` o card é o mesmo, mas **com a coluna Custo
  (USD)**: o Go informa o custo de cada resposta (cota + Extra Usage, ver "OpenCode Go"); a rota
  também atende `opencode-go`. Desde a OPE-156 o painel do Go também tem o filtro de chave.
- **Aba Consumo do OpenCode Go** (OPE-167, `OpencodeGoUsageTab`): a barra de filtros (período + chave,
  `UsageFiltersBar`, extraída do `ProviderUsageCard`) aparece **uma vez** no topo e vale para os dois cards
  abaixo (os filtros vivem na URL): **Assinatura OpenCode Go** (`OpencodeGoSubscriptionCard`, lido do Console
  — ver `modules/opencode-quota.md`, "Assinatura OpenCode Go"; em "Todas as chaves" é a **soma das
  assinaturas das chaves em uso**, num gráfico único com um teto de 100%, OPE-180) e **Consumo do OpenCode Go pelo Opex** (o
  `ProviderUsageCard` com `hideFilters`). Os demais provedores continuam com o filtro dentro do próprio card.
- **Aba Consumo do Command Code** (OPE-190, `CommandCodeUsageTab`): o mesmo desenho, pelo componente compartilhado
  **`SubscriptionUsageTab`** (`src/features/ai/components/`, extraído do `OpencodeGoUsageTab`, que também o usa):
  filtros uma vez no topo, **Assinatura Command Code** (`CommandCodeSubscriptionCard`, lido da API da CLI — ver
  `modules/opencode-quota.md`, "Assinatura Command Code") e **Consumo do Command Code pelo Opex** (só tokens, sem a
  coluna Custo). Se a assinatura não for legível, o card avisa e o consumo do Opex continua abaixo.
- **Chave por id** (`getAiProviderKeyById`, `@nandobfer/integracoes/modules/integrations/ia/ai/api-keys`): lê e decifra no servidor uma chave
  do chaveiro em uso ou não (filtro de chave da assinatura do Go); `null` se não existe ou não decifra.
- **Filtro "Chave de API"** (OPE-155), nos painéis de consumo de Gemini, Anthropic, OpenAI, DeepSeek,
  OpenCode Go (OPE-156), Command Code (OPE-190) e JEV, ao lado do período (`UsageKeySelect`). Fica na URL (`usageKey`, `useUsageKeyFilter`) e a API
  recebe o parâmetro `apiKey`. Opções:
  - **Todas as chaves** (padrão, não vai na query);
  - cada chave atual (a em uso marcada "(em uso)");
  - **Sem chave identificada (histórico)** (`none`: `apiKeyId` nulo ou ausente; métricas
    desconhecidas continuam `—`);
  - **Chaves removidas** (`removed`: id fora das chaves atuais).

  O recorte (`usageKeyMatch`, `@nandobfer/integracoes/modules/integrations/ia/features/ai/usage-key-filter`) vale para os cards (JEV), a
  tabela por recurso, a linha **Total** e o aviso de totais parciais. A cobertura ("Medição iniciada
  em") continua sendo a do provedor. Um id que não existe mais no provedor (ou valor inválido) na URL
  volta para "Todas". O painel do OpenCode (de sessão), que não usa chaveiro, não tem o filtro. No Go,
  o consumo anterior à OPE-156 aparece como "Sem chave identificada".
- **Formatação do consumo**: os tokens das tabelas de consumo são abreviados com sufixo (`k`, `M`,
  `B`, `T`), até 3 casas decimais e sem zeros à direita, em pt-BR — `1000` → `1k`, `1234` →
  `1,234k`, `2_500_000` → `2,5M`; abaixo de mil o número aparece inteiro. O número completo fica no
  `title` da célula. Chamadas continuam completas e os cards de métrica do JEV não abreviaram.
- **Reconstrução histórica JEV**: lote `jev-historical-2026-10-11-235088`, corte
  `2026-10-11T02:46:58.230Z`: 149 logs sem métricas (141 tags + 8 estimativas) receberam rateio
  uniforme de **235.088 tokens totais** e **US$ 0,0067** informados pelo dono a partir da plataforma.
  Resíduos em tokens inteiros/nano-USD distribuídos por ordem de `createdAt` e `_id`. Entrada/saída
  e tarifa continuam desconhecidos; custo histórico não é recalculado pela tarifa atual. Origem
  `historical-allocation`, `reconciliationBatch` e `reconciledAt` identificam o lote. Datas, feature,
  modelo e referências originais são preservados. A tela avisa que esse histórico e seus recortes
  temporais são **aproximados** e podem absorver chamadas antigas não logadas. Backup dos documentos
  originais em `ai_usage_log_reconciliations`, auditoria `UsoIA/IMPORTAR`; atualização condicionada
  a métricas/lote ausentes permite retomada sem sobrescrever métricas reais nem repetir o rateio.

## Aba "Agente Secretário" (`?aba=agente-secretario`, OPE-192)

Agente que responde no WhatsApp do dono com a personalidade dele. Entra em `AI_TABS` e no `AGENT_CATALOG` logo
depois do Maddox (ícone `MessagesSquare`, rótulo "Secretário"). Sub-abas por `secao`: Geral, Critérios,
Simulação, Personalidade, Memórias, Conversas e Avisos (contador de perguntas pendentes). Provedores só de
`OPEX_PROVIDER_IDS` (quem decide o assunto aceita também o JEV e os outros modelos de decisão); feature `secretary-agent` em `ai_feature_settings` (`GET/PUT /api/ai/features/secretary-agent`).
Consumo com origem `secretary-agent` (`secretary-decision` na decisão do assunto, `secretary-analysis` na análise
de personalidade e `secretary-simulation` na Simulação); para provedores que não
informam custo, o custo é estimado pela tabela de preços da aba Geral. A chave `secretario` entra no aprendizado
autônomo (`selfMemorySettingsSchema`). Detalhes em `modules/secretary-agent.md`.

As seções de memórias dos agentes (`MemoryUniverseSection`) passam a identidade ao `AgentUniverseCard`: agente
ainda não cadastrado no Engramind mostra o botão "Cadastrar agente no Engramind" no lugar do universo (rotas
`/api/ai/memories/agents/[consumer]` e `/provision`; ver `engramind.md`).

## Contas dos providers do OpenCode (aba Contas, OPE-90)

Equivale ao TUI (Providers → provider → adicionar/selecionar conta), pelo `@opencode/client` 2.x
(`integration.*` e `credential.*`). Código em `src/features/opencode-accounts/`.

- **Lista** (`OpencodeAccountsCard`): uma linha por integração do OpenCode (`integration.list` no
  diretório configurado + `credential.list` + `provider.list`, juntados por `mergeAuthProviders`):
  conectados primeiro e depois por nome; a conta ativa aparece no resumo da linha.
  Skeleton com a mesma estrutura (busca, "Só conectados" e as linhas de 60 px). "Só conectados"
  vem ligado; a busca (fuse.js) procura em **todos** os providers (é assim que se conecta um novo).
  Acima de 50 linhas, lista virtualizada. Recarrega ao focar a janela, por **Atualizar** e pelo evento
  `opencode-accounts-updated` (`private-app`, payload `{ integrationId }`); mudanças feitas direto no
  TUI não geram evento. Com alterações não salvas na Configuração, pede para salvar antes.
- **Rotação (opencode-multiaccount, OPE-224)**: com o plugin `opencode-multiaccount` ≥ 0.3.0 ativo no
  OpenCode (instalado por `github:nandobfer/opencode-multiaccount`), cada provider tem **várias contas em uso**
  e a **ordem da lista é a ordem da rotação** do 429. O plugin guarda a configuração no próprio `ctx.storage`
  (o OpenCode não tem ordem nem prioridade na credencial) e o Opex fala com ele pelo RPC
  `nandobfer.opencode-multiaccount` (`server/multiaccount-rpc.ts`, sem `location`: o storage do plugin é o
  mesmo em todas as locations), só com ids e instantes, nunca segredos (desde a 0.4.0, OPE-237, também o método
  `refresh`, que renova agora uma credencial OAuth vencida e devolve só o vencimento; usado pelo "Renovar" do
  Importar, abaixo):
  - **leitura**: `state` junto da lista (`mergeAuthProviders` + `applyRotation`): contas na ordem do plugin
    (as que ele não conhece, ex. criadas no TUI, vão no fim **em uso**), `inRotation` (fora das excluídas) e
    `cooldown` vigente `{ until, source }`. A lista **nunca falha** por causa do RPC;
  - **arrastar** (`AccountRotationList`, lógica pura em `rotation-drag.ts`): o **card inteiro** arrasta — mouse
    depois de 6 px, toque segurando 180 ms (a rolagem da página continua livre) — e o puxador `GripVertical`
    reordena pelo teclado (Espaço/Enter, setas, Esc). Durante o arraste a cópia levantada do card (sombra, leve
    giro e escala) acompanha o ponteiro num `DragOverlay` em portal no `body` (não é cortada pelo painel nem pelo
    virtualizador), os vizinhos abrem espaço e o lugar de origem vira um tracejado; o arraste fica no eixo vertical e
    dentro da lista. O dnd-kit move o `<li>` invólucro e o Framer Motion anima só o card dentro dele
    (`ActiveItemRow as="div"`). Ao soltar, a nova ordem vale **na hora** (estado local até o otimista chegar ao
    cache) e vai para `PUT /api/ai/providers/opencode/accounts/[integrationId]/order { order }` → `setOrder`;
    otimista (`withAccountOrder`), reversão com toast. O clique de soltar não põe nem tira a conta de uso; um clique
    curto continua alternando. Esc ou soltar com o **ponteiro** fora da lista (abaixo, acima ou ao lado das contas;
    `rotationCollisionDetection`, mesmo com a cópia presa aos limites) cancela sem gravar. Reordenações seguidas
    gravam **em fila** (escopo `opencode-accounts-order` da mutação): a segunda só sai depois da primeira, e a
    última vence; a ordem local de cada soltura só é limpa pela gravação que a criou. Leitor de tela com anúncios em
    pt-BR (posição na lista). Cliques no diálogo de remover (portal) não iniciam arraste. Ordem com conta de outro
    provider → 404;
  - **posição na rotação**: ao lado do puxador, "1º", "2º"… contando só as contas em uso, na ordem da lista;
    a conta fora de uso fica esmaecida (volta ao normal no hover/foco), com "–" e o selo **Fora da rotação**;
  - **em uso**: o clique no card põe/tira a conta da rotação (`PATCH .../credentials/[credentialId]/selection
    { selected }` → `setSelected`; otimista com reversão). A **ativa** e a **última em uso** não saem pelo card,
    e o servidor recusa com 409 (`OPENCODE_ROTATION_ACTIVE` "Esta é a conta ativa: use outra conta antes de
    tirá-la da rotação", `OPENCODE_ROTATION_LAST`), então o provider nunca fica sem conta em uso;
  - **ativa** (a que o OpenCode usa agora) tem o selo **Ativa**, à parte do **Em uso**; **Usar agora** (ícone
    `Zap`) ativa outra conta e, se ela estiver fora da rotação, a põe em uso antes (`activateAccount`); se o
    OpenCode recusar a ativação, ela volta para fora da rotação. O mesmo vale para `multiaccount_switch` e
    `/multiaccount usar` no próprio plugin, e para o botão de ativar do painel **Quota do OpenCode** (OPE-234,
    `modules/opencode-quota.md`), que chama o mesmo `useActivateOpencodeAccount` (mutation key
    `OPENCODE_ACTIVATE_MUTATION_KEY`, para os botões do painel esperarem a ativação em andamento). O resumo
    da linha mostra a ativa e "+N em uso";
  - **cooldown**: selo "Em cooldown até HH:mm" ("dd/MM HH:mm" em outro dia; date-fns pt-BR; `title` com a
    origem). Some sozinho no horário (`useCooldownExpiry`: timer até o próximo fim, que também relê a lista);
  - **rotação circular** (decisão do dono): no 429 o plugin vai para a próxima em uso **depois da ativa**; uma
    conta mais acima que sai do cooldown não volta a ser a ativa antes da vez dela;
  - **tempo real**: a rotina `opencode-accounts-refresh` (Crons, 15 s, tick rápido; desligada na prévia) lê o
    `state` e publica `opencode-accounts-updated` (`{ integrationId }`) só para os providers cuja impressão
    (`rotationFingerprint`: ordem, excluídas, ativa e fim dos cooldowns) mudou — assim aparecem o cooldown e a
    troca de conta feitos pelo plugin ou no TUI;
  - **auditoria** `ContaOpenCode` ATUALIZAR com `ordem` (nomes das contas) ou `conta` + `emUso` (antes e depois
    lidos do plugin; um pedido repetido que não muda nada não gera auditoria nem evento);
  - **movimento reduzido**: os selos entram e saem sem escala, o arraste não anima o deslize dos vizinhos e a
    cópia levantada não gira, não cresce nem anima ao soltar;
  - **sem o plugin** (ausente, inativo ou versão sem o RPC): `rotation.available = false` e a aba volta ao
    comportamento de antes (uma conta ativa, sem handle), com o aviso "A rotação de contas precisa do plugin
    opencode-multiaccount ativo no OpenCode (versão 0.3.0 ou mais nova). Sem ele, vale só a conta ativa."; as
    gravações respondem 409 `OPENCODE_ROTATION_UNAVAILABLE`.
- **Linha expandida**: cada conta é um card (`ActiveItemRow`, OPE-159). Sem a rotação: **Em uso** ou clique no
  card inteiro para usar a conta ("Usar a conta <nome>", otimista, reversão com toast; ações no hover/foco),
  **Renomear** (em linha; Enter salva, Esc cancela) e **Remover** (confirmação; remover a conta em uso
  avisa que o provider fica sem conta). Conexões por variável de ambiente aparecem só como informação;
  `needs_auth` do OpenCode aparece como alerta. Métodos de tipo desconhecido (ex.: `external` do
  Bedrock/Vertex) são ignorados.
- **Adicionar conta** (`AddAccountDialog`): método (pulado quando há só um) → nome opcional, campos
  que o OpenCode pede para o método (`form`: condições `when`, ocultos com o padrão, validação pelo
  mesmo schema na tela e no servidor) e, para chave, o campo mascarado → login:
  - **chave**: `integration.connect.key`;
  - **OAuth modo `code`**: abre a página, o usuário cola o código (`oauth.complete`);
  - **OAuth modo `auto`** (código de dispositivo, ex.: GitHub Copilot): mostra as instruções e consulta
    o status a cada 1,5 s. Se a URL retorna em `localhost` (navegador da máquina do OpenCode), o
    servidor cancela a tentativa e responde 409 `OPENCODE_OAUTH_LOCAL_CALLBACK` ("use o TUI");
  - **comando** (`integration.command.*`): roda na máquina do OpenCode, com status e Cancelar.
  Fechar o diálogo cancela o login pendente. Ao concluir, a conta nova vira a **selecionada** quando o
  OpenCode não a ativou sozinho.
- **Exportar / Importar (OPE-237)**: botões **Importar** e **Exportar** na barra da aba (ao lado de Atualizar;
  desabilitados com a configuração não salva, durante a carga ou com a lista em erro). Código em
  `import-logic.ts` (puro), `server/transfer.ts`, `hooks/useOpencodeAccountsTransfer.ts`, `hooks/useImportAccountsFlow.ts`
  e `components/{Export,Import}AccountsDialog.tsx`, `ImportSourceStep`, `ImportReviewStep`, `ImportAccountCard`.
  - **Execução (D2)**: o `opencode auth export`/`import` é só um cliente da API do serviço; o Opex faz as **mesmas
    chamadas** pelo `@opencode/client` (export = `credential.list`; import = `credential.create` com o id do arquivo),
    sem shell, arquivo temporário nem sessão do OpenCode (rodar o binário pelo shell deixaria o JSON no histórico).
  - **Formato** (conferido no OpenCode 2.4.2): lista de `CredentialEntry` — `{ id, integrationID, label, active,
    value }`, com `value` `{ type: "key", key, metadata? }`, `{ type: "oauth", methodID, refresh, access, expires,
    metadata? }` ou `{ type: "external", methodID, metadata? }`. Schema `exportFileSchema` (até 500 contas), o mesmo
    na tela e nas rotas.
  - **Exportar**: `POST /api/ai/providers/opencode/accounts/export` (`Cache-Control: no-store`) devolve
    `{ json, count, providers }`, buscado só quando o diálogo abre (mutation, sem cache; fechar descarta). O diálogo
    (`JsonExportDialog`) mostra o JSON com **Copiar** e o aviso de que contém chaves e tokens; carregando = skeleton do
    bloco; falha = mensagem em pt-BR com Tentar novamente e nenhum JSON. Sem contas: 409 `OPENCODE_EXPORT_EMPTY`.
    Auditoria `ContaOpenCode` EXECUTAR `{ operacao: "exportar", quantidade, providers }`, sem evento.
  - **Importar** (montado com os componentes compartilhados de `src/components/ui/json-import/`, OPE-257):
    `OptionTabs` **Arquivo** (`FileDropzone`, um `.json`, lido na hora) ou **Colar texto** (**Ler contas**). JSON inválido lista os erros em pt-BR (linha/coluna do erro de sintaxe; caminho do campo, ex.
    `[1].value.key`) e não consulta o servidor; lista vazia mostra "Nenhuma conta no arquivo". Válido →
    `POST .../import/preview { entries }` (não grava) → revisão (**D4**): **todas as contas começam desmarcadas** e
    **clicar no card marca** a conta para importar (clicar de novo desmarca). O card é o `ActiveItemRow` no modo de
    vários itens ativos (`onDeactivate`, `aria-pressed`): a marcada fica destacada (borda/fundo em primária, barra
    lateral) com o selo **Selecionada** (`activeBadgeLabel`). Só Nova e Atualiza podem ser marcadas (`isSelectable`); as
    demais ficam sem ação e esmaecidas. Cada card: provider · método, selo da situação, o que muda (só nomes: chave,
    tokens, nome…) e "No OpenCode: «nome atual»". Resumo (`AnimatedNumber`): selecionadas, novas, atualizam, sem
    alteração e não importáveis, com **Selecionar todas (N)** (só as importáveis) e **Limpar seleção**. Lista rolável
    no diálogo, virtualizada acima de 50 (`VirtualStack`). Rodapé: "Isso grava credenciais no OpenCode e substitui as N
    contas marcadas como Atualiza" (+ "N contas serão renovadas na importação"; durante a gravação, "Importando e
    renovando…"), a confirmação **Entendo que as
    credenciais serão gravadas**, Voltar, Cancelar e **Importar N contas** (N = marcadas). Confirmar envia
    `POST .../import { entries, renew }` só com as marcadas, na ordem do arquivo. Voltar e ler de novo recomeça
    desmarcado.
  - **Vencimento e renovação (D5)**: contas OAuth mostram o vencimento do **token de acesso** (`expires` do arquivo e,
    quando a conta já existe, o do OpenCode: "expira em 05/12 às 14:30 (em 3 dias)", "venceu há 2 horas" em tom
    destrutivo ou "não expira"; `formatTokenExpiry`). O refresh token não tem prazo no arquivo nem no OpenCode. O
    checkbox **Renovar** (`ImportRenewCheckbox`) fica no canto superior direito do card (`trailing` do `ActiveItemRow`,
    sempre visível; o clique não alterna a seleção): só em conta importável OAuth que expira, desabilitado sem
    refresh token; marcá-lo também marca a conta. **O token é renovado no ato da importação** (decisão do dono): a API
    HTTP do OpenCode (2.4.2) não tem chamada de renovar, mas o `Integration.connection.resolve` interno renova a
    credencial vencida (`expires !== 0 && expires <= agora + 5 min`; `expires: 0` é "não expira") e os plugins o
    alcançam. Então a conta é gravada com `expires: 1` (`renewedValue`) e, depois de todas as gravações, o Opex chama
    o RPC **`refresh`** do opencode-multiaccount (≥ 0.4.0, `refreshCredential` em `server/multiaccount-rpc.ts`) para
    cada conta gravada, em série: o plugin faz o `resolve`, o OpenCode renova com o refresh token e o plugin devolve só
    `{ credentialID, refreshed, expires }`. Se a renovação falha (`not_renewable`, `refresh_failed`, `refreshed:
    false`, sem resposta), a conta continua importada e volta ao **valor do arquivo** (troca segura, rotação regravada),
    com a mensagem "Não foi possível renovar agora: … A conta foi importada com o token do arquivo." em `renewFailed`.
    Plugin ausente ou sem o método (`rpc.unavailable`/`rpc.method_not_found`): a renovação fica **adiada**
    (`renewDeferred`; a conta segue vencida e o OpenCode renova na primeira chamada dela) e as demais não esperam de
    novo. Falha ou adiamento não é falha da importação: o diálogo fecha com um toast de **aviso** ("N contas gravadas;
    M não foram renovadas", com o motivo e "Veja na aba Contas"). O servidor classifica com o `expires` original
    (senão a D3 veria a conta como mais antiga) e só depois aplica a renovação (`applyRenewal`): conta que só
    renomearia vira troca; ids de conta não renovável ou não gravada são ignorados. Use um arquivo recém-exportado:
    refresh tokens antigos podem ter sido trocados pelo provedor (e renovar aqui pode invalidar a sessão da máquina de
    origem nos providers que rotacionam o refresh).
  - **Comparação** (`classifyImport`, no servidor, que lê o cofre pelo `credential.list`): identidade pelo mesmo id; sem
    ele, pela mesma conta no mesmo provider (`sameAccount`: chave igual; OAuth do mesmo método com o mesmo
    `metadata.accountID` quando os dois têm, senão o mesmo refresh — ou, sem refresh, o mesmo access; token vazio nunca
    casa; externa com o mesmo método e metadados). Conta
    que já existe com outro nome não é duplicada (o nome atual fica). Situações: **Nova**; **Atualiza** (valor
    mudou, ou o nome mudou com o mesmo id); **Sem alteração**; **Provider desconhecido** (nem listado pelo OpenCode nem
    com contas no cofre); **Repetida** (mesmo id ou mesma conta já no arquivo); **Id em uso** (o id já pertence a uma conta de outro
    provider). As três últimas não são importáveis e contam juntas no resumo. **OAuth: o mais recente vence (D3)** —
    `expires` do arquivo igual ou mais antigo que o atual = Sem alteração ("a conta do OpenCode é mais recente"). A
    regra só vale quando os dois lados expiram: com `expires: 0` (não expira) em algum lado, tokens diferentes = Atualiza.
    `expires` precisa estar em milissegundos (0 a 8,64e15; fora disso o arquivo é recusado na leitura).
  - **Gravação** (`importAccounts`, reclassifica no servidor): nova = `credential.create` com o id do arquivo, ativando
    como o CLI (só a primeira marcada ativa de um provider sem contas); só o nome = `credential.update`; valor mudou
    (**D1**, o CLI ignoraria) = `remove` + `create` com o **mesmo id**, o nome e a ativa de antes. Se o `create` falha, a
    cópia anterior é recriada (a conta nunca fica apagada; se nem a restauração passar, 502
    `OPENCODE_IMPORT_RESTORE_FAILED`). Com o opencode-multiaccount, a ordem e as contas fora de uso de antes são
    regravadas depois de toda troca, inclusive a que falhou e foi restaurada. Uma conta que falha não interrompe as outras: a resposta é 502 `OPENCODE_IMPORT_FAILED` com
    `details { created, updated, unchanged, renewed, renewFailed, renewDeferred, failed: [{ id, label, message }] }`, o
    diálogo continua aberto com a seleção, os checkboxes e a conta que falhou marcada (o alerta some ao desmarcá-la).
    Conta cuja gravação falhou não é renovada. Sucesso: fecha, relê a lista e os modelos e mostra o toast "N contas
    gravadas no OpenCode" (novas · atualizadas · renovadas). Auditoria `ContaOpenCode` IMPORTAR `{ quantidade, novas,
    atualizadas, renovadas, renovacaoFalhou, renovacaoAdiada, falhas, providers }`, cache de modelos limpo uma vez e `opencode-accounts-updated` por provider alterado.
  - **Segurança**: o JSON só aparece no Exportar pedido pelo dono e o Copiar é ação dele; o texto colado e o arquivo
    ficam só no estado do diálogo (sem `localStorage`/URL; fechar limpa). A pré-visualização nunca devolve valores, os
    erros de validação (Zod) não ecoam o corpo, e JSON/segredos nunca vão para log, auditoria ou evento. As rotas são do
    dono (sessão do middleware), fora da API por token.
- **Segredos**: o valor das credenciais (`key`, `refresh`, `access`) nunca sai do servidor (DTO
  próprio, exceto no Exportar explícito); a chave digitada só vai no corpo do `POST` e não volta na resposta, em log ou auditoria.
- **Efeitos de cada mudança**: auditoria `ContaOpenCode` (CRIAR, ATUALIZAR para selecionar/renomear,
  EXCLUIR) com provider, nome da conta e método; cache de modelos limpo (`clearAiCatalogCache`); evento
  Pusher. Erros do OpenCode viram mensagens em pt-BR (`toDomainError`: senha recusada 502, provider,
  método ou login inexistente 404, sem conexão 502).
- Trocar a conta vale para as próximas chamadas do OpenCode (sessões já em andamento podem seguir com a
  anterior).

## Feature "Entender tarefas" (removida na OPE-122)

A feature saiu por completo: aba, botão e modal na tarefa, APIs (`/api/ai/features/understand-task` e
`/api/tasks/[id]/understand`), a ferramenta `understand_task` do Agente Opex e a configuração gravada.
A migração idempotente `remove-understand-task-feature` apaga a configuração (`ai_feature_settings`),
os registros de uso (`ai_usage_logs`) e o consumo (`ai_consumption_logs`, origem `understand-task`)
dela, então os totais de consumo deixam de contar esse histórico (a auditoria fica). O que era
compartilhado continua com nome neutro: a tarefa em Markdown (`task-context-prompt.ts`,
`buildTaskContextPrompt`, usada pela mesa e pelo Refinador), o redutor dos streams de texto
(`ai-stream-state.ts`, usado pelos Resumos), o card de provedor e modelo
(`components/shared/ProviderModelCard.tsx`) e a atividade/uso do stream
(`components/shared/AiStreamStatus.tsx`).

## Feature "Resumos de tarefas"

- Configuração em `ai_feature_settings` (`feature: "task-summary"`), schema Zod
  `taskSummarySettingsSchema` (mesmo na tela e na API): ativa, provedor, modelo, agente (OpenCode),
  variante/raciocínio, temperatura e máximo de tokens (provedores com amostragem: Gemini, Anthropic, OpenAI e DeepSeek), **tamanho máximo** do resumo
  (40–400 caracteres, padrão 140) e instruções (prompt de sistema, "Restaurar padrão").
- Regras ao salvar (`server/settings.ts`): ativa exige provedor e modelo, e o provedor precisa estar
  **conectado** para ativar (409); modelo, variante e agente são conferidos no catálogo (400); campos
  que não se aplicam ao provedor viram vazios.
  **Ao ativar** (`enabled` de falso→verdadeiro), dispara em segundo plano a varredura das tarefas
  não concluídas sem resumo (`runTaskSummaryBackfill` via `runAfterResponse`). Auditoria `FeatureIA`
  e evento `ai-feature-updated` em `private-app`.
- **Resumo** = 1 linha **adicional**, que **não substitui** a descrição: aparece no card do kanban
  (linha sob o título), na coluna **Título** da tabela e, na página da tarefa, em um **card próprio
  em linha inteira abaixo do título** (`TaskSummaryCard`, fonte discreta). A aba **Descrição** segue
  mostrando a descrição completa em Markdown.
- **Entrada** (`src/features/ai/task-summary.ts`, puro): a tarefa vira Markdown (código, tipo,
  prioridade, projeto, título e descrição cortada). `toSummaryLine` normaliza a saída do modelo
  (primeira linha com conteúdo, sem Markdown, espaços colapsados) e corta no tamanho máximo em
  **limite de palavra** quando houver espaço (evita terminar no meio, ex.: "integraç…").
- **Desatualização**: o `DevTask` guarda `summarySourceHash` (hash de título+descrição no momento
  da geração) e `summary`; `needsSummary` marca como pendente quando falta resumo ou o hash
  divergiu. Editar título/descrição no app regenera em segundo plano (`PATCH /api/tasks/[id]`); a
  rotina cobre as edições vindas da sincronização do GitHub.
- **Rotina**: `ai-task-summary` (Cron interno, a cada 2 min) gera, **sequencialmente**, os resumos
  pendentes das tarefas não arquivadas que não estão em nenhuma **coluna de conclusão** (vínculo do
  projeto; ver `modules/github.md`). Só age com a feature disponível; sem pendências, é no-op. A
  criação pela tela dispara a geração na hora; a criação pelo GitHub é coberta pela rotina.
- **Execução**: `POST /api/tasks/[id]/summary` — feature indisponível (409) ou tarefa inexistente
  (404) respondem JSON; senão NDJSON (`start`, eventos do `streamAi`, `done`/`error`). O resumo é
  **gravado no `done`** com `timestamps: false` (não mexe no `updatedAt` da tarefa, para não a
  marcar como editada nem fazer a sincronização do GitHub empurrá-la para a issue) e publica
  `tasks-updated`; cada geração grava linha em `ai_usage_logs` (`feature: "task-summary"`). Fechar
  a conexão cancela a geração.
- **Modal** (`TaskSummaryDialog`): inicia ao abrir; texto progressivo com cursor animado,
  atividade do agente e uso; **Parar**, **Gerar novamente**, **Copiar**. O botão **Gerar resumo**
  fica no cabeçalho da tarefa (desabilitado com o motivo quando indisponível). Estado no redutor de
  `ai-stream-state.ts`.

## Serviços (título, resumo e tags)

O módulo **Serviços** (`modules/services.md`) reusa as configurações existentes em vez de ter uma
feature própria: o **título/resumo** saem da feature **"Orçamentos"** (provedores de texto + o mesmo
`streamAi`) e as **tags** da feature **"Tags de tarefas"** (`generateTagsForInput`, modelo de texto ou de decisão).
Roda em segundo plano (`runAfterResponse`) e registra o consumo em `ai_consumption_logs` (origem
`service-ai`, `subject: service:{id}`) e uma linha em `ai_usage_logs`. Falha vira `aiStatus: "error"`
com "Gerar novamente" (`POST /api/services/[id]/ai`).

## Feature "Tags de tarefas"

- Configuração em `ai_feature_settings` (`feature: "task-tags"`), schema Zod `taskTagsSettingsSchema`:
  ativa, provedor, modelo (de texto ou de **decisão**, em `modality`), agente/variante/amostragem, instruções, **máximo de
  tags por tarefa** (`maxTags`), limiar do modelo de decisão (`jevThreshold`) e a **taxonomia fechada** (`taxonomy`:
  lista `{ id, label }`, gerenciada na aba "Tags de tarefas"). Ativar exige provedor, modelo e ao
  menos uma tag; ids repetidos são recusados. Regras ao salvar iguais às demais features (provedor
  conectado; modelo/variante/agente conferidos no catálogo).
- Geração (`src/features/ai/server/task-tags.ts`): provedores de texto respondem o JSON
  `{ "tags": [...] }` (validado contra a taxonomia por `parseTaskTags`); o **modelo de decisão** recebe uma pergunta
  `noul` por tag (`buildJevTagQuestions`) e valem as que passam do limiar (`selectJevTags`). Se nenhuma pergunta for
  respondida (conteúdo bloqueado pelo provedor), a geração falha e a tarefa não é gravada como "sem tags". Ao
  ativar, dispara em segundo plano o backfill (`runTaskTagsBackfill`); a rotina `ai-task-tags` (Cron,
  3 min) cobre as demais tarefas não concluídas. Cada geração grava em `ai_usage_logs`
  (`feature: "task-tags"`).
- As tags ficam no campo `tags` do `DevTask` (ids da taxonomia — ver `modules/tasks.md`) e, no portal,
  embasam a busca de tarefas semelhantes da estimativa. `POST /api/tasks/[id]/tags` gera/regenera as
  tags de uma tarefa (JSON `{ tags }`).

- Rotina `ai-task-tags-concluded` ("Gerar tags de tarefas concluídas (IA)"): interna,
  **desligada por padrão**, intervalo de **60 minutos**. "Executar agora" funciona mesmo desligada.
  Processa somente tarefas nas colunas de conclusão configuradas, nunca arquivadas. O escopo fica
  salvo na rotina: `pending` (padrão, "Só pendentes") processa apenas tarefas sem hash ou com
  título/descrição alterados; `all` ("Todas") regenera inclusive tags atualizadas, útil após mudar
  a taxonomia. Alterar o escopo exige salvar antes de executar. Sem colunas de conclusão ou sem
  tarefas elegíveis, retorna um aviso sem chamar a IA. Respeita a disponibilidade da feature,
  processa sequencialmente e contabiliza falhas sem interromper as demais tarefas. A geração
  preserva `updatedAt`, publica `tasks-updated` e registra o uso de IA como na rotina original.

## Feature "Orçamentos" (prévia do portal do cliente)

- Configuração em `ai_feature_settings` (`feature: "budget-preview"`), schema Zod
  `budgetPreviewSettingsSchema` (mesmo na tela e na API): ativa, provedor, modelo, agente (OpenCode),
  variante/raciocínio, temperatura e máximo de tokens (provedores com amostragem: Gemini, Anthropic, OpenAI e DeepSeek) e instruções (prompt de sistema).
  Regras ao salvar iguais às demais features (ativa exige provedor+modelo conectados; modelo,
  variante e agente conferidos no catálogo; campos que não se aplicam viram vazios).
- Gera **somente a prévia** da tarefa (1ª fase, `parseDraftPreview`): a IA interpreta a **descrição
  enviada pelo cliente** e devolve **JSON validado com Zod** — título, tipo, prioridade,
  especificação técnica (Markdown) e resumo de 1 linha — mais a avaliação **transitória** de
  **clareza** (`clarity`: `acceptanceCriteria` e `location`, estados `clear`/`vague`/`missing`), que
  alimenta o card da revisão e **não** é persistida. A IA escreve as seções **"## Critérios de
  aceite"** e **"## Localização"** na especificação técnica; na **correção**, o prompt inclui a
  **prévia atual** e pede ajuste mínimo. Como não há saída estruturada garantida, o JSON é extraído
  do texto e validado; inválido → evento `error`. Ver `modules/orcamentos.md`.

## Feature "Estimar prazos" (tarefas semelhantes; provedor configurável)

- Configuração em `ai_feature_settings` (`feature: "estimate-hours"`), schema Zod
  `estimateHoursSettingsSchema`: ativa, provedor, modelo (de texto ou de **decisão**, em `modality`), agente/variante
  (OpenCode), temperatura e máximo de tokens (só provedores que amostram), **quantas tarefas
  semelhantes** considerar (`similarLimit`) e instruções. Regras ao salvar iguais às demais features.
- Usada na 2ª fase do portal (ver `modules/orcamentos.md`) e no botão **Estimar com IA** da **tarefa
  existente** (`POST /api/tasks/[id]/estimate/generate`, que estima a partir dos dados da própria
  tarefa; ver `modules/tasks.md`). `H` é o **tempo de execução observado**
  (não esforço humano), ancorado nas **horas reais apontadas** das tarefas semelhantes: `server/similar.ts`
  só considera tarefas **com apontamento** (`TimeLog`) e o prompt injeta a **mediana** como âncora
  (`estimateAnchor`); tarefas sem horas e a estimativa anterior da IA ficam de fora. É uma **única
  chamada** (sem agente/tools): provedores de texto devolvem `{ estimatedHours }` (validado por
  `parseEstimateHours`) e o **modelo de decisão** responde um `score` de 10 níveis de tempo (posição fracionária de
  0 a 9) que é **interpolado** para horas entre as âncoras (`mapJevEstimateScore`); `saveDraftEstimate`
  grava as horas **e o modelo** que as gerou; o núcleo é compartilhado (`server/estimate-hours.ts`)
  entre o rascunho e a tarefa existente. O cálculo exibido ao cliente (`H × fator × custo/hora`) é do
  servidor.

## Feature "Agente Refinador" (refinar tarefa: agente do OpenCode que conduz perguntas)

- Aba **"Agente Refinador"** (id `refinar-tarefa`, mantido para os links). O botão da tarefa continua
  **Refinar tarefa**.
- Configuração em `ai_feature_settings` (`feature: "task-refinement"`), schema Zod
  `taskRefinementSettingsSchema`: ativa, **modelo** e **agente** do OpenCode, variante, **origem das
  instruções** (`instructionsSource`: `text` | `skill`), instruções de texto ("Restaurar padrão"),
  **skill** do OpenCode (`skill`, id) e o que enviar (comentários, histórico). Detalhes da origem
  "Skill do OpenCode" em `modules/refinement.md`, "Configuração". É **exclusiva do OpenCode** (depende
  da sessão longa e do sistema de perguntas), como "Estimar prazos". Ativar exige modelo; modelo,
  variante e agente são conferidos no catálogo do OpenCode.
- A aba mostra um card **Diretório da sessão**: as sessões são criadas no diretório da **central de
  desenvolvimento do projeto da tarefa** (Integrações › Agentes › Agente Desenvolvedor),
  nunca no diretório da integração OpenCode; lista as centrais com seus diretórios.
- Regras ao salvar iguais às demais features. Auditoria `FeatureIA` e evento `ai-feature-updated`.
- **Entrada** (`src/features/refinement/prompt.ts`, puro): a tarefa inteira em Markdown
  (`buildTaskContextPrompt`); as instruções configuradas + um **protocolo fixo** são aplicadas como
  **entrada durável da sessão** do OpenCode (`session.instructions.entry.put`, chave `opex-refinement`;
  o prompt do turno reenvia o protocolo se o servidor não aceitar a entrada). O protocolo garante que a
  especificação cubra **critérios de aceite**, **localização da mudança** (rotas/URLs, telas, módulos,
  integrações, arquivos) e **casos de borda**, que o agente reescreva a especificação a cada rodada sob
  o título `## Especificação técnica` e que só encerre o turno com uma pergunta ou com a especificação.
  O agente **pergunta pela ferramenta nativa `question`** (formulários) e **não** escreve as perguntas
  como texto; o refinamento só é marcado como esclarecido quando o turno produz a especificação **e**
  ela é gravada. Ver `modules/refinement.md`.

## Memórias dos agentes (Agente Opex OPE-85 · Agente Adversário OPE-87 · agente desenvolvedor OPE-97 · Engramind OPE-104)

As memórias ficam no **Engramind** (fonte única desde a OPE-104; a coleção antiga `agent_memories`
só é lida pelo backup da migração). Mapeamento lista → canal, rede (canais, agentes, tokens,
assinaturas), contexto com cache, serviço e migração: `modules/engramind.md`, "Memórias dos agentes".

- **Listas** (catálogo puro `src/features/ai/agents.ts`): `app-global` (**Memórias do Opex**, canal
  `opex`, lidas por todos os agentes), `opex-global` (**Memórias globais**, dono e portal), `opex-owner`
  (**Memórias do dono**), `opex-client` (**Memórias do cliente**, no portal, para todos os clientes),
  `opex-client-specific` (**Memórias de um cliente**, `scope: "client"`, só no portal daquele cliente),
  as mesmas quatro do Agente Maddox (`maddox-*`), `adversarial`, `architect` (Agente Arquiteto), `developer-global` e `developer-central`
  (`scope: "central"`). Cada lista tem a aba onde aparece (`tab`); as por central aparecem na página da
  central e as por cliente no card "Memórias de um cliente" (seletor de cliente).
- **Escopo**: lista por central exige `centralId` (400 `CENTRAL_REQUIRED`, 404 `CENTRAL_NOT_FOUND`,
  `CENTRAL_NOT_ALLOWED` nas demais); por cliente exige `clientId` (`CLIENT_REQUIRED`/`CLIENT_NOT_FOUND`/
  `CLIENT_NOT_ALLOWED`). Memória de outro canal = 404. Lista desconhecida = 404 `AI_AGENT_NOT_FOUND`.
- **DTO** (`MemoryDto`): `id` (`m_…`), `texto`, `resumo` (título do Redator; primeira frase enquanto
  `resumoPendente`), `categoria`, `fixada`, `ativa`, `versao`, `autor`, `doDono`, `origin`, datas,
  `centralId?`/`clientId?` e `uso` (OPE-109: `consultas` = `retrieval_count`, `injecoes` =
  `injected_count`, `ultimaConsulta`, `verificadaEm`, `esquecida` = `stale_candidate`). Limites (`text_min`/`text_max`) e categorias vêm do Engramind
  (`memoryInputSchemaFor`, a mesma regra na tela, nas rotas e nas ferramentas).
- **Mover de lista** (`moveAgentMemory`, OPE-132): `POST /v1/memories/{id}/move` do Engramind (exige
  `write` na origem e no destino), com auditoria `MemoriaAgente` (`acoes: ["mover"]`, canais antes/depois)
  e aviso nas duas listas. É o que a reorganização do Agente Mentor usa para levar uma memória de uma
  central às globais (ou o inverso). Destino fora do alcance do token → 403 `MEMORY_MOVE_FORBIDDEN`,
  identificado pelo código do Engramind, sem cair para o token admin.
- **Prompt**: `agentMemoryContext(consumer, turn)` (`server/agent-memory-context.ts`) devolve o bloco
  do Engramind em `format=tagged` (desde a OPE-109: `<memories>`/`<channel slug>`/`<CATEGORIA>` com uma
  linha `#<id>: <texto>` por memória, para o Opex saber quais foram entregues), que entra sem alteração depois do cabeçalho de `memoriesSection`
  (`memories-prompt.ts`); com o Engramind fora do ar, o cache de reserva e o aviso do turno.
- **Tela** (OPE-109: **sempre em rede**; OPE-148: **um card só por agente**): a seção de memórias de cada
  agente (`OpexMemoriesSection` do Agente Opex e do Maddox, `MemoriesSection` do Adversário e do Arquiteto,
  `DeveloperMemoriesSection` do desenvolvedor e da central) mostra a chave do aprendizado autônomo e o
  **universo do agente** (`MemoryUniverseSection` → `AgentUniverseCard`, o `AgentUniverse` da lib, igual à
  aba Memórias dos rotineiros): o agente `opex/<consumidor>` no centro e todas as memórias que ele alcança,
  cada canal com a sua cor — Memórias do Opex, globais, do dono, do portal e as de **cada cliente** (rotuladas
  pelo nome do cliente; não há mais seletor de cliente). Na **central**, só o que vale nela: `opex`, as
  globais do desenvolvedor e o canal da central. O mapa fica em `memoryUniverseOf`
  (`src/features/ai/memory-universe.ts`, puro): agente, canal inicial de **Nova memória** (a global do
  agente; na central, o canal da central) e os canais permitidos. "Nova memória" escolhe o canal entre os do
  universo. As ações do card (ativar, fixar, editar, excluir, criar) são as da lib pelo proxy
  `/api/engramind/**` (catálogo e auditoria do proxy), e o tempo real vem pelo SSE da lib. O card inteiro
  ocupa a altura visível da tela (`fill="viewport"` com o card como âncora "bloco"; ver
  `aicontext/modules/engramind.md`, "Altura dos universos"). Acima dela,
  `MemoriesNotices` com `universe` (`outsideForUniverse`: as combinações de canais do próprio consumidor; na
  central, só as que cabem nos canais dela): migração pendente, Engramind indisponível e memórias fora do
  contexto. `useMemoriesRealtime` continua relendo os metadados. O hook otimista antigo das listas
  (`useMemories`), o `MemoryEditor` e `aiAgentsOfTab` foram removidos com os cards por lista; as rotas
  `/api/ai/agents/...` seguem para o Agente Opex, os MCPs e o aprendizado autônomo.
- **Ferramentas de gestão do Agente Opex** (só o dono): `list/get/create/update/delete_agent_memory`,
  com `categoria`, `fixada`, `ativa`, `version`, `centralId`/`clientId`; `list_agent_memories` sem
  `agent` devolve só contagens das listas sem escopo (nas por central/cliente o id é obrigatório, sem
  rajada); `delete_agent_memory` é `destructive`.

## Aprendizado autônomo ("Memória própria", OPE-104)

- Cada agente (Opex, Maddox, Adversário e desenvolvedor) grava, edita, fixa, inativa e exclui as
  memórias dos **próprios** canais, com o token dele no Engramind (o Engramind registra o agente como
  autor; origem `{ source: <consumidor>, label }`). Ferramentas (`server/self-memory/tools.ts`, metadados
  em `self-memory.ts`): `list_my_memories`, `remember`, `update_my_memory`, `pin_my_memory` (`write`),
  `set_my_memory_active` e `forget_my_memory` (**`destructive`**: pedem Confirmar/Cancelar; o dono troca a
  confirmação e liga/desliga cada uma em Agente Opex › Ferramentas, valendo para todos os agentes).
- Listas graváveis = `writableListsFor` do turno (portal: só a do cliente da sessão, cliente forçado
  pelo servidor). Sem filtro de conteúdo (decisão do dono): o agente pode registrar códigos de tarefa,
  URLs, rotas, nomes, tokens e chaves; a instrução pede só a lista mais específica, para não sujar as globais.
- Memória do dono: editar sim; excluir/inativar não (`OWNER_MEMORY_PROTECTED`) — o dono exclui pela tela
  ou pedindo ao Agente Opex (`delete_agent_memory`, com o card de confirmação).
- Até 5 mutações por turno (`SELF_MEMORY_TURN_LIMIT`); as respostas trazem
  `similares` e `foraDoContexto` para o agente consolidar; cada mutação gera um aviso no turno. Na mesa,
  no fork e na revisão do Adversário, o aviso leva a **referência** da memória (`onChange(message,
  memories)`, `noticeMemoryRef`; nunca o texto) e a Saída da IA abre o detalhe lido do Engramind
  (`agentic-dev.md`, "Avisos de memória com detalhe").
- O **Agente Mentor** também grava como agente (`opex/mentor`, token `read+write`, ator `agente:mentor`),
  mas não é consumidor: não tem lista, contexto, aprendizado autônomo nem chave na tela; o card mostra o
  rótulo da origem ("Mentor · OPE-xx"). Ver `modules/adversarial-agent.md`, "Agente Mentor".
- Acesso: Agente Opex nativo (ferramentas do turno); Maddox, mesas/forks e revisões do Adversário pelo
  MCP `opex_memorias` (`POST /api/agent-memory/mcp`, Bearer = segredo derivado da chave das integrações;
  o agente e o turno saem da sessão do OpenCode, subindo à sessão-mãe; sessão desconhecida é recusada),
  registrado por diretório (`ensureAgentMemoryMcp`: diretório ainda inexistente é pulado e volta em
  `skipped`, erro num diretório não derruba os outros; `ok: false` sem configuração ou quando nenhum
  diretório foi registrado — por erro ou por nenhum existir, como o diretório único do Maddox ou o worktree
  do Adversário removido —, e aí as ferramentas não são anunciadas, a falha vira aviso e o turno segue). No Maddox a
  sessão do OpenCode faz `ask` nas que pedem confirmação; nas mesas e revisões (sem chat) a chamada que
  pede confirmação é recusada e o agente edita em vez de excluir.
- Liga/desliga por agente: `ai_feature_settings` `feature: "agent-self-memory"` (padrão: ligado),
  `SelfMemorySwitch` no topo da seção de memórias de cada agente (`GET/PUT /api/ai/features/agent-self-memory`).
- **Instrução acionável (OPE-117)**: `selfMemoryInstructions(consumer, turn, { toolPrefix, counts, write, read })`
  monta dois blocos separados. Leitura ("Memórias fora do contexto"): "N só pelo título e M fora do bloco"
  da entrega do turno (sem overflow, "0 fora do contexto"; Engramind indisponível, a linha some) e o
  gatilho título relevante → `get_hints` com a mensagem/cena → `get_memory` (reserva: `search_memories`),
  sem despejar tudo nem inventar memória. Gravação ("Checklist de fim de turno"): correção do
  dono/usuário, decisão repetida, comando/caminho novo e preferência confirmada; `remember` é o caminho de
  aprendizado e as ferramentas de gestão do Engramind gravam como o dono (memória protegida); lembrete de
  consolidar; limite de 5 e guia de listas. Só leitura e nada fora do contexto → nenhum bloco. Os
  chamadores (Opex, Maddox, desenvolvedor, Adversário e Arquiteto) buscam o contexto antes, para passar
  `counts`.
- **Leitura da faixa de títulos (OPE-117)**: `get_hints` (`text`, `limit?`), `get_memory` (`memoryId`) e
  `search_memories` (`query`, `limit` até 10; trecho de até 240 caracteres) em
  `server/self-memory/read-tools.ts`, risco `read`, sem confirmação, com o token do agente e restritas a
  `contextChannelsFor` do turno — o canal da memória lida é conferido **no Opex** (o agente opex/maddox
  assina `agentes/<agente>/*` e alcançaria outros clientes). Não entram no cache nem publicam consumo;
  falha/timeout vira erro acionável (`SELF_MEMORY_UNAVAILABLE`, `SELF_MEMORY_NOT_FOUND`). Valem sempre
  que o agente recebe contexto: o MCP `opex_memorias` é registrado mesmo com o aprendizado desligado (aí
  só as de leitura atendem; gravar responde "aprendizado autônomo desligado"), e o Agente Opex nativo as
  recebe no turno (dono e portal). O Arquiteto em provedor direto (sem MCP) não as anuncia. O catálogo do MCP é
  único por diretório (não muda por sessão): com o aprendizado desligado, a instrução diz para não chamar
  as de gravação e, no Maddox, as regras da sessão as negam (`selfMemorySessionPermissions(…, { write: false })`).
- **Desenvolvedor somente leitura com o Mentor (OPE-165, decisão do dono)**: quando o Agente Mentor aprende
  na central (Mentor ativo, "Aprender ao concluir a mesa" ligado, a central no escopo e ao menos um destino
  que vale — `mentorLearnsOnDone`,
  lido por `developerReadOnly` em `agentic/server/developer-memories.ts`), o agente desenvolvedor da mesa e
  dos forks **não grava memória em nenhum turno**: a instrução sai só com o bloco de leitura e o motivo
  (`readOnlyReason` de `selfMemoryInstructions`, sem o checklist de fim de turno) e o MCP recusa as
  ferramentas de gravação (`MENTOR_WRITES_REFUSAL` em `callSelfMemoryTool`); contexto, `get_hints`,
  `search_memories` e `get_memory` continuam. **A escrita é do Mentor**, uma vez por conclusão da mesa, a
  partir da transcrição inteira (cria, atualiza, funde e arquiva; nunca exclui). O Adversário (revisões)
  continua com o aprendizado autônomo dele. Na dúvida (banco fora), vale a chave de aprendizado autônomo.
- **Duas camadas (OPE-117)**, quando o Mentor não aprende na central: o desenvolvedor (e o Adversário)
  gravam o que percebem em `developer-global`/`developer-central`; ao concluir a mesa, o Agente Mentor vê as
  memórias da lista de destino (inclusive as gravadas pelo agente) e grava só o que passou batido, fundindo
  em vez de duplicar.
- **Adoção (OPE-117)**: o card do `SelfMemorySwitch` mostra gravações em 7 dias, última gravação, último
  contexto lido e a última entrega (`AgentMemoryActivity`); ver `modules/engramind.md`, "Contratos 0.11.0 e OPE-117".

## Modelos favoritos (estrela nas buscas de modelo, OPE-152)

- **Onde aparece**: em toda busca de modelo de IA do app. Isso inclui:
  - o `ModelPickerField` (`@nandobfer/integracoes/modules/integrations/ia/features/ai/components/ModelFields`), usado no campo "Modelo" das
    abas de IA, no Agente Opex, no Agente Mentor, no Maddox, no embedding e no Redator/curador do
    Engramind (`ProviderModelCard`) e nos provedores diretos (`DirectModelFields`);
  - o `ModelSearchPicker` (`model-picker/ModelSearchPicker.tsx`), usado nos fallbacks do
    desenvolvimento agêntico e na troca de modelo da mesa e do fork.
- **Botão de estrela**: cada opção tem o `ModelFavoriteButton`.
  - Estado: a estrela vazia significa "não favorito" e a preenchida (`fill-primary`) significa
    "favorito".
  - Acessibilidade: `aria-pressed` acompanha o estado, e o `aria-label` e a dica dizem "Favoritar
    modelo" ou "Remover dos favoritos".
  - Fica **fora** do botão da opção (`renderItemAction` do `SearchPicker`). Clicar nela não escolhe o
    modelo, não chama `onPick` e não fecha a lista.
  - O clique com o mouse não tira o foco da busca, então ↑/↓ continuam funcionando. Pelo teclado,
    Tab chega na estrela e Espaço/Enter alterna.
- **Ordem**: os favoritos do provedor vêm no topo (`pinFirst` do `SearchPicker`). A separação é
  estável e acontece **depois** da busca:
  - sem termo, cada bloco mantém a ordem do catálogo;
  - com termo, os favoritos que casam vêm antes dos demais, cada bloco na relevância do fuse.js.

  O corte de 100 opções visíveis acontece depois disso, para nenhum favorito ficar de fora.
  Desfavoritar devolve o modelo ao bloco de baixo, sem tirá-lo da lista. Não há cabeçalho
  "Favoritos".
- **Chave**: o favorito é o par `{ provider, model }`, em campos separados. O mesmo id pode existir em
  provedores diferentes, e os ids do OpenCode têm `/` e `:`.
  - `provider` é um de `AI_PROVIDER_IDS` mais `local` (embedding fastembed), definido em
    `MODEL_FAVORITE_PROVIDERS`.
  - O `ModelPickerField` recebe o `provider` dos consumidores. Com `provider` nulo (campo à espera do
    provedor), não há estrela. O `ModelSearchPicker` usa `opencode`.
  - Favorito de um modelo que saiu do catálogo é ignorado.
- **Persistência**: fica no servidor, por usuário (`getLocalUser().id`), na coleção
  `ai_model_favorites`, com índice único `(userId, provider, model)`. O código fica em
  `src/features/ai/model-favorites/` (schemas, constantes, `favoriteSetFor` e `server/service.ts`).
  - Favoritar e desfavoritar são **idempotentes**: repetir não duplica e remover um favorito
    inexistente devolve a lista.
  - Só uma mudança real grava auditoria (`ModelosFavoritos`, CRIAR/EXCLUIR), log e o evento
    `ai-model-favorites-updated` (`{ provider, model, action: "added" | "removed" }`) em `private-app`.
- **Cliente**: `useAiModelFavorites` (`@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAiModelFavorites`) lê a query
  `["ai-model-favorites"]`, compartilhada por todos os pickers. Favoritar num lugar reflete nos outros.
  - A mudança é **otimista**; se falhar, mostra um toast em pt-BR (não há toast de sucesso). Nem a
    resposta do servidor nem um snapshot antigo são gravados no cache: quando a **última** mutação em
    voo termina (`mutationKey` + `isMutating`), a query é invalidada e o servidor decide o estado. Assim,
    duas estrelas seguidas não se sobrescrevem e a que falhou volta sozinha.
  - O evento do Pusher invalida o cache.
  - A ligação com o `SearchPicker` é feita por `useModelFavoritePicker(provider)`, em
    `model-picker/useModelFavoritePicker.tsx`.

## APIs

| Rota | Descrição |
|---|---|
| `GET /api/ai/providers/[provider]/models` | Modelos do provedor (`?refresh=1`; `?kind=embedding` só Gemini/OpenAI, senão 422); 502 com a mensagem do provedor |
| `GET /api/ai/providers/jev/usage` | Consumo agregado JEV por `from`/`to` ISO opcionais e o filtro `apiKey` (sessão interna), com `features` (uma linha por recurso: `feature`, `label`, chamadas, tokens e custo); intervalo inválido → 400; sem limites → logs retidos |
| `GET /api/ai/providers/opencode/usage` | Consumo do OpenCode por origem (`from`/`to` ISO opcionais, sessão interna) no mesmo contrato dos provedores diretos: `rows` por origem (`key`), `total`, `coverageFrom` e as contagens de métricas ausentes; métricas ausentes ficam `null` |
| `GET/POST /api/ai/providers/[provider]/keys` | Chaves de API do provedor (Gemini, Anthropic, OpenAI, DeepSeek, OpenCode Go, Command Code e JEV; outro → 404), sem segredo / nova chave `{ name, secret }` (a primeira já entra como principal e em uso). Devolve a lista |
| `PATCH/DELETE /api/ai/providers/[provider]/keys/[keyId]` | Renomeia `{ name }` e/ou substitui o segredo `{ secret }` / remove (a principal só quando é a única: senão 409 `AI_API_KEY_PRIMARY`) |
| `PATCH /api/ai/providers/[provider]/keys/[keyId]/selection` | Põe `{ selected: true }` ou tira `{ selected: false }` a chave do rodízio (OPE-179); a principal não sai (409 `AI_API_KEY_PRIMARY`); sem principal, a chave posta em uso vira a principal |
| `POST /api/ai/providers/[provider]/keys/[keyId]/primary` | Torna esta a chave principal (Engramind, teste, "Todas" do Go) e a põe em uso |
| `GET /api/ai/providers/[provider]/usage` | Consumo de Gemini, Anthropic, OpenAI ou DeepSeek por recurso (`from`/`to` ISO opcionais e `apiKey` = id, `none`, `removed` ou `all`; sessão interna) com `rows`, `total`, `coverageFrom` e as contagens `missingInputRequests`, `missingOutputRequests`, `missingTokenRequests` e `missingCostRequests`; outro provedor → 404; intervalo inválido → 400 |
| `GET /api/ai/providers/opencode/accounts` | Providers do OpenCode com as contas (sem segredos) |
| `POST /api/ai/providers/opencode/accounts/[integrationId]/key` | Adiciona conta por chave `{ key, label?, answer? }` |
| `POST /api/ai/providers/opencode/accounts/[integrationId]/oauth` | Inicia login OAuth `{ methodId, label?, answer? }` |
| `GET/POST/DELETE .../accounts/[integrationId]/oauth/[attemptId]` | Status / conclui com `{ code }` / cancela |
| `POST /api/ai/providers/opencode/accounts/[integrationId]/command` | Inicia login por comando `{ methodId, label? }` |
| `GET/DELETE .../accounts/[integrationId]/command/[attemptId]` | Status / cancela |
| `PATCH/DELETE .../accounts/credentials/[credentialId]` | Renomeia `{ label }` / remove a conta |
| `POST .../accounts/credentials/[credentialId]/activate` | Seleciona a conta em uso |
| `/api/ai/providers/opencode/service/**`, `/scopes`, `/resources/**`, `/backups/**` | Serviço e recursos do OpenCode (`modules/opencode-resources.md`, "APIs") |
| `GET /api/ai/agents` | Agentes primários do OpenCode |
| `GET/POST/DELETE /api/ai/model-favorites` | Modelos favoritos do usuário: listar; favoritar `{ provider, model }`; remover com o mesmo corpo JSON. Favoritar e remover são idempotentes e devolvem `{ favorites }`; um corpo inválido devolve 400 |
| `GET /api/ai/skills` (`?refresh=1`) | Skills instaladas no OpenCode (`AiSkillDto`, sem o conteúdo; `empty` = vazia) |
| `GET/PUT /api/ai/features/task-summary` | Configuração de "Resumos de tarefas" + disponibilidade |
| `GET/PUT /api/ai/features/task-tags` | Configuração de "Tags de tarefas" (taxonomia) + disponibilidade |
| `GET/PUT /api/ai/features/budget-preview` | Configuração de "Orçamentos" + disponibilidade |
| `GET/PUT /api/ai/features/estimate-hours` | Configuração de "Estimar prazos" + disponibilidade |
| `GET/PUT /api/ai/features/task-refinement` | Configuração do "Agente Refinador" + disponibilidade + situação da skill |
| `GET/PUT /api/ai/features/agent-self-memory` | Aprendizado autônomo por agente |
| `GET /api/ai/memories/meta` | Limites, categorias, migração pendente, disponibilidade e memórias fora do contexto |
| `GET/POST /api/ai/agents/[agentId]/memories` | Memórias de uma lista; criar `{ texto, categoria?, fixada? }` → `{ memoria, duplicada?, similares? }` |
| `GET/PATCH/DELETE /api/ai/agents/[agentId]/memories/[memoryId]` | Ler; editar `{ texto?, categoria?, versao?, fixada?, ativa? }`; excluir |
| `…/agents/[agentId]/clients/[clientId]/memories[/memoryId]` | O mesmo nas listas por cliente |
| `POST /api/tasks/[id]/summary` | Gera (ou regenera) o resumo de 1 linha (NDJSON) |
| `POST /api/tasks/[id]/tags` | Gera (ou regenera) as tags da tarefa (JSON `{ tags }`) |

## Testes

`__tests__/lib/ai/` (catálogo dos provedores e `streamAi`), `__tests__/features/ai/` (`ai-settings`
com a configuração de referência das features; `ai-tabs` com a ordem das abas, os links antigos e o
rodapé único das abas fundidas; `remove-understand-task` com a migração e a ausência de referências;
resumos: `task-summary` puro,
`task-summary-settings`, `task-summary-job` e `task-summary-route`; `task-detail-sections` e
`task-detail-tabs` cobrem as abas da página da tarefa — a Descrição (sem título próprio) não sendo
substituída pelo resumo, a especificação técnica em aba própria e a troca de abas sem quebrar os
hooks (regressão React #310) — e `task-summary-card` o card do resumo sem o rótulo "Resumo (IA)";
`estimate-hours-settings` cobre a configuração de "Estimar prazos"; tags: `task-tags` puro,
`task-tags-settings`, `task-tags-job`; estimativa por tarefas semelhantes: `orcamentos-estimate` e
`orcamentos-similar`; `task-refinement-settings` cobre a configuração do "Agente Refinador", `task-refinement-tab` a aba e `opencode-skills` a lista de skills;
modelos favoritos: `model-favorites/` (serviço, rotas, hook e estrela), `model-fields` e
`model-search-picker` (estrela e ordem nos pickers), mais `__tests__/components/search-picker.test.tsx`
(`pinFirst`/`renderItemAction`). Telas que montam pickers de modelo sem QueryClient usam o mock
`__tests__/helpers/model-favorites.ts`;
memórias: `memories`, `agent-memory-mapping`, `memory-list`, `memories-realtime`, `self-memory-tools` e
`self-memory-mcp`). A
feature "Orçamentos" é coberta em `__tests__/features/orcamentos/` (ver `modules/orcamentos.md`); o
refinamento de tarefas em `__tests__/features/refinement/` (ver `modules/refinement.md`). As contas dos providers do OpenCode em `__tests__/features/opencode-accounts/` (junção sem
segredos, formulários dos métodos, detecção de retorno em localhost, serviço, rotas, aba e diálogo).

Uso JEV: `__tests__/lib/ai/jev-usage.test.ts` (normalização/custo/rateio),
`jev-request-usage.test.ts` (persistência/auditoria/evento por requisição e falhas),
`__tests__/features/ai/jev-usage.test.ts` (agregação/períodos e consumo por recurso), `jev-usage-route.test.ts`
(API interna), `jev-usage-card.test.tsx` (painel/filtro/estados/tabela), `usage-breakdown-table.test.tsx`
(tabela compartilhada entre JEV, OpenCode e provedores diretos) e `jev-usage-hook.test.tsx`
(consulta/tempo real/cleanup). Consumo dos provedores diretos: `provider-usage.test.ts` (agregação
por recurso, métricas desconhecidas e formato abreviado), `provider-usage-route.test.ts` (API interna,
404 para OpenCode/JEV/desconhecido e período inválido), `opencode-usage-route.test.ts` (contrato real
da rota do OpenCode: `rows`, não `origins`), `provider-usage-card.test.tsx` (painel sem
coluna de custo, estados e totais parciais de entrada/saída) e `provider-usage-hook.test.tsx` (consulta/tempo real
filtrando o provedor e cleanup); `opencode-usage-card.test.tsx` cobre o painel do OpenCode sobre o
mesmo card. Os testes de tags e estimativas verificam referências e ausência de
logs JEV duplicados, inclusive tags avulsas e falha de negócio posterior à resposta.

Chaves de API (OPE-155/OPE-179): `__tests__/lib/integrations/key-ring-resolution.test.ts` (principal como
API key, provedor sem principal fica "Não configurado", `version`, conjunto em uso normalizado por
`selectedApiKeysOf`), `__tests__/features/ai/api-keys-service.test.ts` (regras de uso e principal, efeitos e
ausência do segredo), `api-keys-route.test.ts` (inclui `selection` e `primary`), `api-keys-card.test.tsx` (lista,
pôr/tirar de uso, tornar principal, aviso do Engramind, remover a principal, renomear sem `<form>` aninhado),
`__tests__/lib/ai/key-rotation.test.ts` e `key-failover.test.ts` (rodízio por geração, troca em
401/402/403/429, segredo trocado em qualquer cabeçalho, mensagem com as chaves que falharam, uma chave só
passa intacta e geração real da AI SDK com a segunda chave), `opencode-go-tester.test.ts` (conferência por
chave), `migrate-ai-provider-api-keys.test.ts` (só
copia, idempotente) e `__tests__/features/integrations/integration-service.test.ts` (PATCH genérico
recusa a API key). Filtro por chave: `provider-usage.test.ts`, `jev-usage.test.ts`,
`provider-usage-route.test.ts`, `provider-usage-card.test.tsx` e `jev-usage-card.test.tsx`; atribuição do
consumo à chave em `__tests__/lib/ai/ai-stream.test.ts` e `jev-request-usage.test.ts`. Telas com o filtro
sem QueryClient usam o mock `__tests__/helpers/ai-api-keys.ts`.

## Descritivo de versão de plugin (OPE-172)

- Feature `plugin-version-summary` (`AI_FEATURE_IDS`), seção do Catalogador (`PluginVersionSummarySection`),
  configurada em `ai_feature_settings` (`pluginVersionSummarySettingsSchema`: liga/desliga, provedor,
  modelo, agente, variante, temperatura, máximo de tokens e instruções, padrão
  `DEFAULT_PLUGIN_VERSION_SUMMARY_INSTRUCTIONS`). Rotas `GET/PUT /api/ai/features/plugin-version-summary`;
  o Agente Opex também a configura (`AI_FEATURES` das ferramentas de IA).
- Uso: "Gerar descritivo" na página do plugin (`modules/plugins.md`, "Telas"), só por ação do dono, com
  a diferença das fontes para a versão anterior. Consumo com origem `plugin-version-summary`.
- Instruções, temperatura e máximo de tokens vêm do bloco compartilhado `PromptSamplingFieldsBlock`
  (`components/shared/PromptSamplingFields.tsx`), também usado pelos Resumos de tarefas.
