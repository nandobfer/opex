import { describe, expect, it } from 'vitest'

import { REFINEMENT_PROTOCOL, REFINEMENT_SPEC_HEADING } from '@/features/refinement/constants'
import { extractTechnicalSpec, extractTechnicalSpecDetail, refinementWaitingReason } from '@/features/refinement/logic'
import { buildRefinementFinalizePrompt, buildRefinementInstructions, buildRefinementPrompt, buildRefinementResumePrompt } from '@/features/refinement/prompt'
import { DEFAULT_TASK_REFINEMENT_SETTINGS } from '@/features/ai/schemas'
import type { TaskDetailDto } from '@/features/tasks/types'

describe('extractTechnicalSpec', () => {
  it('extrai o corpo da última seção de especificação técnica', () => {
    const text = `Uma introdução.\n\n${REFINEMENT_SPEC_HEADING}\n\n# Tarefa\n- critério de aceite\n- edge case`
    expect(extractTechnicalSpec(text)).toBe('# Tarefa\n- critério de aceite\n- edge case')
  })

  it('usa a última ocorrência (a especificação é reescrita a cada rodada)', () => {
    const text = `${REFINEMENT_SPEC_HEADING}\n\nversão antiga\n\n${REFINEMENT_SPEC_HEADING}\n\nversão nova`
    expect(extractTechnicalSpec(text)).toBe('versão nova')
  })

  it('para no próximo título de nível 2', () => {
    const text = `${REFINEMENT_SPEC_HEADING}\n\nespecificação\n\n## Dúvidas\n- nada`
    expect(extractTechnicalSpec(text)).toBe('especificação')
  })

  it('aceita variantes do título (nível, caixa e acento)', () => {
    expect(extractTechnicalSpec('### Especificação Técnica\n\nalgo')).toBe('algo')
    expect(extractTechnicalSpec('## Especificacao tecnica\n\nalgo')).toBe('algo')
    expect(extractTechnicalSpec('####   ESPECIFICAÇÃO   TÉCNICA\n\nalgo\n\n##### sub\nmais')).toBe('algo\n\n##### sub\nmais')
  })

  it('não confunde um título de nível superior com a seção', () => {
    // `### Especificação técnica` termina no próximo `## ` (nível igual ou mais alto).
    const text = '### Especificação técnica\n\nespecificação\n\n## Outra seção\nignorar'
    expect(extractTechnicalSpec(text)).toBe('especificação')
  })

  it('título colado ao preâmbulo (blocos do turno na mesma linha): o preâmbulo não entra no corpo', () => {
    expect(extractTechnicalSpec('Aqui está a especificação consolidada:## Especificação técnica\n\n- critério')).toBe('- critério')
    expect(extractTechnicalSpec('Pronto.#### Especificação técnica\nalgo\n#### Fim\nfora')).toBe('algo')
  })

  it('aceita sufixo depois de "técnica" iniciado por separador; o corpo começa na linha seguinte', () => {
    expect(extractTechnicalSpec('## Especificação técnica — DND-56\n\ncorpo')).toBe('corpo')
    expect(extractTechnicalSpec('## Especificação técnica: resumo\ncorpo')).toBe('corpo')
    expect(extractTechnicalSpec('## Especificação técnica (v2)\ncorpo')).toBe('corpo')
    expect(extractTechnicalSpec('## Especificação técnica - x\ncorpo')).toBe('corpo')
  })

  it('preâmbulo colado, sufixo e nível 3 ao mesmo tempo, parando no próximo ###', () => {
    const text = 'Segue:### Especificacao Tecnica — OPE-162\n\n# Tarefa\n- a\n\n### Outra\nfora'
    expect(extractTechnicalSpec(text)).toBe('# Tarefa\n- a')
  })

  it('documento com título `#` próprio: as seções `##` dele fazem parte da especificação (regressão FOM-1)', () => {
    const text = `Decisões fechadas.\n\n${REFINEMENT_SPEC_HEADING}\n\n# Minha despensa\n\nIntro.\n\n---\n\n## 1. Acesso\n- regra\n\n## 2. Item\n| a | b |\n\n### Detalhe\nfim`
    expect(extractTechnicalSpec(text)).toBe('# Minha despensa\n\nIntro.\n\n---\n\n## 1. Acesso\n- regra\n\n## 2. Item\n| a | b |\n\n### Detalhe\nfim')
  })

  it('documento com título `#`: seções `##` sem número (critérios, localização) também são do documento (DND-56)', () => {
    const text = `${REFINEMENT_SPEC_HEADING}\n\n# DND-56\n\n## 1. Modo\nx\n\n### 1.1 Sub\ny\n\n## Critérios de aceite\n- a\n\n## Testes\n- t`
    expect(extractTechnicalSpec(text)).toBe('# DND-56\n\n## 1. Modo\nx\n\n### 1.1 Sub\ny\n\n## Critérios de aceite\n- a\n\n## Testes\n- t')
  })

  it('seção `####` com documento `#`: o próximo `###`/`####` externo continua encerrando', () => {
    const text = '#### Especificação técnica\n\n# Doc\n## Parte\n- a\n\n#### Fora\nfora'
    expect(extractTechnicalSpec(text)).toBe('# Doc\n## Parte\n- a')
  })

  it('seção `###` com documento `#`: subtítulos `###` do documento são preservados', () => {
    const text = '### Especificação técnica\n# Documento\n## 1. Acesso\n### 1.1 Regras\nConteúdo\n## 2. Item\n### 2.1 Campos\nmais'
    expect(extractTechnicalSpec(text)).toBe('# Documento\n## 1. Acesso\n### 1.1 Regras\nConteúdo\n## 2. Item\n### 2.1 Campos\nmais')
  })

  it('seção `####` com documento `#`: subtítulos `###` e `####` do documento são preservados', () => {
    const text = '#### Especificação técnica\n# Documento\n## 1. Acesso\n### 1.1 Regras\n#### 1.1.1 Detalhe\nConteúdo\n## Critérios de aceite\n- a'
    expect(extractTechnicalSpec(text)).toBe('# Documento\n## 1. Acesso\n### 1.1 Regras\n#### 1.1.1 Detalhe\nConteúdo\n## Critérios de aceite\n- a')
  })

  it('documento `#`: título externo que pula nível encerra mesmo depois de subtítulos do documento', () => {
    const text = '### Especificação técnica\n# Documento\n## 1. Acesso\n### 1.1 Regras\nConteúdo\n\n# Outro\n- b\n\n### Fora\nfora'
    expect(extractTechnicalSpec(text)).toBe('# Documento\n## 1. Acesso\n### 1.1 Regras\nConteúdo\n\n# Outro\n- b')
  })

  it('cercas diferentes não se fecham entre si: crases dentro de `~~~` não encerram o bloco', () => {
    const text = '### Especificação técnica\n\n~~~md\n```\n# comentário\n~~~\n- a\n\n### Outra\nfora'
    expect(extractTechnicalSpec(text)).toBe('~~~md\n```\n# comentário\n~~~\n- a')
  })

  it('cerca só fecha com comprimento igual ou maior', () => {
    const text = '### Especificação técnica\n\n````\n```\n# comentário\n````\n- a\n\n### Outra\nfora'
    expect(extractTechnicalSpec(text)).toBe('````\n```\n# comentário\n````\n- a')
  })

  it('comentários `#` dentro de blocos de código não contam como título', () => {
    const text = `${REFINEMENT_SPEC_HEADING}\n\n\`\`\`bash\n# instalar\n## nada\n\`\`\`\n- critério\n\n## Dúvidas\nfora`
    expect(extractTechnicalSpec(text)).toBe('```bash\n# instalar\n## nada\n```\n- critério')
  })

  it('várias ocorrências coladas: vale a última, sem vazar o preâmbulo da anterior', () => {
    const text = 'Intro:## Especificação técnica\n\nantiga\n\nAtualizei:## Especificação técnica\n\nnova\n\nQualquer dúvida, me avise.'
    expect(extractTechnicalSpec(text)).toBe('nova\n\nQualquer dúvida, me avise.')
  })

  it('não trata menção em prosa, entre crases ou sufixo sem separador como título', () => {
    expect(extractTechnicalSpec('Vou escrever a seção `## Especificação técnica` abaixo.\nnada')).toBeNull()
    expect(extractTechnicalSpec('## Especificação técnicas\nnada')).toBeNull()
    expect(extractTechnicalSpec('### Especificação técnica do módulo\nnada')).toBeNull()
    expect(extractTechnicalSpec('##### Especificação técnica\nnada')).toBeNull()
  })

  it('menção em prosa precedida de espaço, mesmo com separador, não sobrepõe a especificação válida', () => {
    expect(extractTechnicalSpec('## Especificação técnica\n\n- critério\n\nAtualizei a seção ## Especificação técnica: ok.')).toBe('- critério\n\nAtualizei a seção ## Especificação técnica: ok.')
    expect(extractTechnicalSpec('## Especificação técnica\n\n- critério\n\nVeja a ## Especificação técnica (v3)')).toBe('- critério\n\nVeja a ## Especificação técnica (v3)')
  })

  it('só preâmbulo (sem título) ou título colado com corpo vazio devolve null', () => {
    expect(extractTechnicalSpec('Segue a especificação consolidada:')).toBeNull()
    expect(extractTechnicalSpec('Segue:## Especificação técnica\n\n  ')).toBeNull()
  })

  it('extractTechnicalSpecDetail indica quando o título só foi reconhecido pela tolerância', () => {
    expect(extractTechnicalSpecDetail(`${REFINEMENT_SPEC_HEADING}\n\nalgo`)).toEqual({ spec: 'algo', tolerant: false })
    expect(extractTechnicalSpecDetail('Segue:## Especificação técnica\nalgo')).toEqual({ spec: 'algo', tolerant: true })
    expect(extractTechnicalSpecDetail('## Especificação técnica: resumo\nalgo')).toEqual({ spec: 'algo', tolerant: true })
    expect(extractTechnicalSpecDetail('sem seção')).toBeNull()
  })

  it('sem a seção ou com corpo vazio, devolve null', () => {
    expect(extractTechnicalSpec('texto sem a seção')).toBeNull()
    expect(extractTechnicalSpec(`${REFINEMENT_SPEC_HEADING}\n\n   `)).toBeNull()
    expect(extractTechnicalSpec('')).toBeNull()
  })
})

describe('REFINEMENT_PROTOCOL', () => {
  it('manda usar a ferramenta de perguntas `question` e não escrever as perguntas como texto', () => {
    expect(REFINEMENT_PROTOCOL).toContain('`question`')
    expect(REFINEMENT_PROTOCOL).toContain('NUNCA escreva as perguntas como texto')
  })

  it('exige a cobertura de aceite, localização e edge cases sob o título canônico', () => {
    expect(REFINEMENT_PROTOCOL).toContain('critérios de aceite')
    expect(REFINEMENT_PROTOCOL).toContain('localização da mudança')
    expect(REFINEMENT_PROTOCOL).toContain('casos de borda')
    expect(REFINEMENT_PROTOCOL).toContain(REFINEMENT_SPEC_HEADING)
  })

  it('só permite encerrar o turno com uma pergunta ou com a especificação (sem encerrar em branco)', () => {
    expect(REFINEMENT_PROTOCOL).toContain('NUNCA encerre sem uma das duas')
  })
})

describe('refinementWaitingReason', () => {
  const base = { runState: 'idle' as const, pendingPermissions: 0, pendingForms: 0, resolved: false }

  it('não espera nada enquanto o agente trabalha', () => {
    expect(refinementWaitingReason({ ...base, runState: 'running' })).toBeNull()
  })

  it('aguardando pergunta/permissão tem prioridade sobre o restante', () => {
    expect(refinementWaitingReason({ ...base, pendingForms: 1 })).toContain('responder uma pergunta')
    expect(refinementWaitingReason({ ...base, pendingPermissions: 1 })).toContain('permitir uma ação')
  })

  it('esclarecido quando resolvido', () => {
    expect(refinementWaitingReason({ ...base, resolved: true })).toContain('esclarecida')
  })

  it('parou sem concluir quando ocioso e sem a especificação', () => {
    expect(refinementWaitingReason(base)).toContain('use Continuar')
  })
})

describe('buildRefinementInstructions', () => {
  it('sempre acrescenta o protocolo com a cobertura exigida (aceite, localização e edge cases)', () => {
    const instructions = buildRefinementInstructions({ instructions: 'Minhas regras.' })
    expect(instructions).toContain('Minhas regras.')
    expect(instructions).toContain(REFINEMENT_PROTOCOL)
    expect(instructions).toContain('critérios de aceite')
    expect(instructions).toContain('localização da mudança')
    expect(instructions).toContain('casos de borda')
    expect(instructions).toContain(REFINEMENT_SPEC_HEADING)
  })
})

describe('buildRefinementPrompt', () => {
  const task = {
    code: 'OPX-1',
    title: 'Ajustar login',
    taskType: null,
    priority: 'medium',
    project: { id: 'p1', name: 'Opex', repo: 'org/opex', sigla: 'OPX' },
    createdAt: null,
    issue: null,
    totalTimeLogged: 0,
    description: 'Ajustar a tela de login.',
    technicalSpec: null,
    comments: [{ id: 'c1', content: 'Usar tokens', createdAt: null }],
    history: [],
    timeLogs: [],
  } as unknown as TaskDetailDto

  it('inclui a tarefa em Markdown e o convite à primeira rodada pela ferramenta de perguntas', () => {
    const prompt = buildRefinementPrompt(task, DEFAULT_TASK_REFINEMENT_SETTINGS.include)
    expect(prompt).toContain('# Tarefa OPX-1: Ajustar login')
    expect(prompt).toContain('Ajustar a tela de login.')
    expect(prompt).toContain('primeira rodada de perguntas')
    expect(prompt).toContain('question')
  })

  it('respeita o que enviar (sem comentários)', () => {
    const prompt = buildRefinementPrompt(task, { comments: false, history: false })
    expect(prompt).not.toContain('Usar tokens')
  })
})

describe('buildRefinementFinalizePrompt', () => {
  it('consolida sem abrir novas perguntas e exige a especificação sob o título canônico', () => {
    const prompt = buildRefinementFinalizePrompt()
    expect(prompt).toContain('NÃO faça novas perguntas')
    expect(prompt).toContain('NÃO use a ferramenta `question`')
    expect(prompt).toContain(REFINEMENT_SPEC_HEADING)
    expect(prompt).toContain('critérios de aceite')
  })
})

describe('buildRefinementResumePrompt', () => {
  it('retoma o esclarecimento e pede a especificação ao final', () => {
    const prompt = buildRefinementResumePrompt()
    expect(prompt).toContain('Retome o refinamento')
    expect(prompt).toContain('`question`')
    expect(prompt).toContain(REFINEMENT_SPEC_HEADING)
  })
})
