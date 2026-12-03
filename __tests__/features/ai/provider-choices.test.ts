import { describe, expect, it } from 'vitest'
import { AI_PROVIDER_IDS, AI_TEXT_PROVIDER_IDS } from '@nandobfer/integracoes/modules/integrations/ia/ai/providers'
import { OPEX_PROVIDER_IDS } from '@/features/opex-agent/constants'
import { anyProviderChoices, apiTextProviderChoices, decisionProviderChoices, isProviderForRole, statusesFor, textProviderChoices, withCustomProviders } from '@/features/ai/provider-choices'

/** Lista compartilhada dos seletores de provedor (OPE-250): fixos do papel e, depois, os customizados. */

const status = (id: string) => ({ id: id as never, integrationId: id, name: id, configured: true, connected: true })
const statuses = [status('opencode'), status('gemini'), status('jev'), status('custom-groq'), status('custom-b')]

describe('provider-choices', () => {
  it('cada papel traz os fixos e depois os customizados, na ordem da situação', () => {
    expect(textProviderChoices(statuses)).toEqual([...AI_TEXT_PROVIDER_IDS, 'custom-groq', 'custom-b'])
    expect(apiTextProviderChoices(statuses)).toEqual([...OPEX_PROVIDER_IDS, 'custom-groq', 'custom-b'])
    expect(anyProviderChoices(statuses)).toEqual([...AI_PROVIDER_IDS, 'custom-groq', 'custom-b'])
    expect(decisionProviderChoices(statuses)).toEqual([...OPEX_PROVIDER_IDS, 'jev', 'custom-groq', 'custom-b'])
  })

  it('sem customizados, a lista é a fixa de sempre', () => {
    expect(textProviderChoices([status('opencode')])).toEqual([...AI_TEXT_PROVIDER_IDS])
    expect(apiTextProviderChoices([])).toEqual([...OPEX_PROVIDER_IDS])
  })

  it('o OpenCode fica fora dos papéis de API e o JEV só entra em "todos" e em quem decide', () => {
    expect(apiTextProviderChoices(statuses)).not.toContain('opencode')
    expect(decisionProviderChoices(statuses)).not.toContain('opencode')
    expect(textProviderChoices(statuses)).not.toContain('jev')
    expect(apiTextProviderChoices(statuses)).not.toContain('jev')
    expect(anyProviderChoices(statuses)).toContain('jev')
    expect(isProviderForRole('apiText', 'opencode')).toBe(false)
    expect(isProviderForRole('decision', 'jev')).toBe(true)
    expect(isProviderForRole('apiText', 'custom-groq')).toBe(true)
  })

  it('ids fora do padrão custom- não vazam e não há repetição', () => {
    expect(withCustomProviders(['gemini'], [status('custom-'), status('custom-Groq'), status('outro'), status('custom-groq'), status('custom-groq')])).toEqual(['gemini', 'custom-groq'])
    expect(isProviderForRole('text', 'custom-')).toBe(false)
  })

  it('statusesFor mantém só os provedores do papel, com os customizados', () => {
    expect(statusesFor('apiText', statuses).map((item) => item.id)).toEqual(['gemini', 'custom-groq', 'custom-b'])
    expect(statusesFor('text', statuses).map((item) => item.id)).toEqual(['opencode', 'gemini', 'custom-groq', 'custom-b'])
  })
})
