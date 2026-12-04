// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useEffect } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Aba "Sentinela" da central (D6) com as execuções separadas (OPE-248, D3): dentro de "Personalizar", cada execução
 * (triagem do plano e conferência de desvios) tem o próprio "Padrão global / Personalizar", com ativação e limiar.
 */

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@/features/sentinel-agent/hooks/useSentinel', async () => {
  const { DEFAULT_SENTINEL_SETTINGS } = await import('@/features/sentinel-agent/schemas')
  const settings = { ...DEFAULT_SENTINEL_SETTINGS, enabled: true, defaults: { ...DEFAULT_SENTINEL_SETTINGS.defaults, triage: { enabled: true, threshold: 70 }, review: { enabled: false, threshold: 80 } } }
  const query = { data: { settings, isDefault: false, availability: { available: true, reason: null }, executions: {}, updatedAt: null } }
  return { useSentinelSettings: () => query }
})

import { DEFAULT_CENTRAL_SENTINEL, type CentralSentinel } from '@/features/sentinel-agent/schemas'
import { SentinelCentralSection } from '@/features/sentinel-agent/components/central/SentinelCentralSection'
import type { CentralForm } from '@/features/agentic/components/central/form'

let current: CentralSentinel | null = null

function Harness({ initial }: { initial: CentralSentinel }) {
  const form = useForm<{ sentinel: CentralSentinel }>({ defaultValues: { sentinel: initial } })
  const value = useWatch({ control: form.control, name: 'sentinel' })
  useEffect(() => {
    current = value
  }, [value])
  return <SentinelCentralSection form={form as unknown as CentralForm} />
}

describe('aba Sentinela da central (OPE-248, D3)', () => {
  it('no Padrão global, o resumo mostra as duas execuções com ativação e limiar do padrão', () => {
    render(<Harness initial={DEFAULT_CENTRAL_SENTINEL} />)
    expect(screen.getByText('Triagem do plano').nextElementSibling?.textContent).toBe('Ligada · limiar 70%')
    expect(screen.getByText('Conferência de desvios').nextElementSibling?.textContent).toBe('Desligada')
  })

  it('personalizar a triagem não obriga a personalizar a conferência', () => {
    render(<Harness initial={{ ...DEFAULT_CENTRAL_SENTINEL, inherit: false }} />)
    const triage = screen.getByTestId('central-sentinel-triage-policy')
    const review = screen.getByTestId('central-sentinel-review-policy')
    // As duas começam no padrão global da execução.
    expect(within(triage).getByText('Ligada · limiar 70%')).toBeTruthy()
    expect(within(review).getByText('Desligada')).toBeTruthy()
    fireEvent.click(within(triage).getByRole('radio', { name: 'Personalizar' }))
    // D6: a triagem personalizada também usa o slider de 5 em 5 (padrão 70 − uma seta = 65).
    fireEvent.keyDown(within(triage).getByRole('slider', { name: 'Limiar da triagem do plano (%)' }), { key: 'ArrowLeft' })
    expect(current!.triage).toMatchObject({ inherit: false, threshold: 65 })
    expect(current!.review).toMatchObject({ inherit: true })
    expect(within(review).queryByLabelText('Limiar da conferência de desvios (%)')).toBeNull()
    // D6: com Padrão global não há slider; a triagem personalizada mostra o dela.
    expect(within(review).queryByRole('slider')).toBeNull()
    expect(within(triage).getByRole('slider', { name: 'Limiar da triagem do plano (%)' }).getAttribute('aria-valuetext')).toBe('65%')
  })

  it('D6: a conferência personalizada usa o slider de 5 em 5 e muda só o limiar dela', () => {
    render(<Harness initial={{ ...DEFAULT_CENTRAL_SENTINEL, inherit: false, review: { inherit: false, enabled: true, threshold: 80 } }} />)
    const review = screen.getByTestId('central-sentinel-review-policy')
    const slider = within(review).getByRole('slider', { name: 'Limiar da conferência de desvios (%)' })
    expect(slider.getAttribute('aria-valuetext')).toBe('80%')
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(current!.review).toMatchObject({ inherit: false, threshold: 85 })
    expect(current!.triage).toMatchObject({ inherit: true })
  })

  it('D6: limiar salvo fora do degrau (73%) aparece como está e, ao mexer, vai para o degrau seguinte', () => {
    render(<Harness initial={{ ...DEFAULT_CENTRAL_SENTINEL, inherit: false, review: { inherit: false, enabled: true, threshold: 73 } }} />)
    const slider = within(screen.getByTestId('central-sentinel-review-policy')).getByRole('slider')
    expect(slider.getAttribute('aria-valuetext')).toBe('73%')
    expect(current!.review.threshold).toBe(73)
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    // O degrau de 5 seguinte (75), e não 73 + 5.
    expect(current!.review.threshold).toBe(75)
  })

  it('a conferência personalizada pode ser desligada sem mudar a triagem', () => {
    render(<Harness initial={{ ...DEFAULT_CENTRAL_SENTINEL, inherit: false, review: { inherit: false, enabled: true, threshold: 90 } }} />)
    const review = screen.getByTestId('central-sentinel-review-policy')
    expect(within(review).getByRole('slider', { name: 'Limiar da conferência de desvios (%)' }).getAttribute('aria-valuenow')).toBe('90')
    fireEvent.click(within(review).getByRole('switch'))
    expect(current!.review).toMatchObject({ inherit: false, enabled: false, threshold: 90 })
    expect(current!.triage).toMatchObject({ inherit: true })
  })
})
