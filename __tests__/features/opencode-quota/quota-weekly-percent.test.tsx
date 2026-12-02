/** @vitest-environment happy-dom */

import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { QuotaWindowDto } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/types"

vi.mock('framer-motion', async () => (await import("../../helpers/framer-motion")).framerMotionMock())

import { QuotaWeeklyPercent } from "@/features/opencode-quota/components/QuotaWeeklyPercent"

const NOW = Date.parse('2026-12-02T12:00:00Z')
const RESET_AT = new Date(NOW + (3 * 24 + 4) * 3_600_000 + 30_000).toISOString()

const weekly = (overrides: Partial<QuotaWindowDto> = {}): QuotaWindowDto => ({ id: 'a.weekly', label: 'Semanal', account: 'pro', usedPercent: 19, value: null, resetAt: RESET_AT, ...overrides })

const trigger = () => document.querySelector('[data-quota-weekly]') as HTMLElement

async function hover() {
  await act(async () => {
    fireEvent.pointerMove(trigger())
    fireEvent.focus(trigger())
  })
}

describe('QuotaWeeklyPercent (OPE-236)', () => {
  it('o hover abre o tooltip do app com "Semanal", o uso, o tempo até o reset e o horário exato', async () => {
    render(<QuotaWeeklyPercent window={weekly()} now={NOW} />)
    expect(screen.queryByRole('tooltip')).toBeNull()
    await act(async () => {
      fireEvent.pointerMove(trigger())
    })
    const tooltip = await screen.findByRole('tooltip')
    expect(tooltip.textContent).toBe('Semanal: 19% usado, reinicia em 3 d 4 h')
    const content = document.querySelector('[data-quota-weekly-tooltip="a.weekly"]')!
    expect(content.textContent).toContain('Semanal')
    expect(content.textContent).toContain('19%')
    expect(content.querySelector('[data-quota-weekly-reset]')!.textContent).toMatch(/^Reinicia em 3 d 4 h · \d{2}\/\d{2} às \d{2}:\d{2}$/)
    // Barra com a cor do nível (19% = ok).
    expect(content.querySelector('[data-quota-weekly-bar]')!.getAttribute('data-level')).toBe('ok')
  })

  it('abre no foco do teclado e fecha no Esc', async () => {
    render(<QuotaWeeklyPercent window={weekly()} now={NOW} />)
    await act(async () => {
      trigger().focus()
    })
    expect(await screen.findByRole('tooltip')).toBeTruthy()
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('é um botão sem title nativo, com o uso e o reinício no nome acessível', () => {
    render(<QuotaWeeklyPercent window={weekly()} now={NOW} />)
    const button = screen.getByRole('button', { name: 'Semanal: 19% usado, reinicia em 3 d 4 h' })
    expect(button).toBe(trigger())
    expect(button.hasAttribute('title')).toBe(false)
    expect(button.textContent).toMatch(/│\s*19%$/)
  })

  it('o relógio de 30 s atualiza o tempo restante sem fechar o tooltip', async () => {
    const { rerender } = render(<QuotaWeeklyPercent window={weekly()} now={NOW} />)
    await hover()
    expect((await screen.findByRole('tooltip')).textContent).toMatch(/3 d 4 h$/)
    await act(async () => {
      rerender(<QuotaWeeklyPercent window={weekly()} now={NOW + 3_600_000} />)
    })
    expect(screen.getByRole('tooltip').textContent).toMatch(/3 d 3 h$/)
    expect(document.querySelector('[data-quota-weekly-reset]')!.textContent).toMatch(/^Reinicia em 3 d 3 h/)
  })

  it('sem horário de reset, mostra só o uso, sem a linha de reinício', async () => {
    render(<QuotaWeeklyPercent window={weekly({ resetAt: null, usedPercent: 90 })} now={NOW} />)
    expect(trigger().getAttribute('aria-label')).toBe('Semanal: 90% usado')
    await hover()
    expect((await screen.findByRole('tooltip')).textContent).toBe('Semanal: 90% usado')
    expect(document.querySelector('[data-quota-weekly-reset]')).toBeNull()
    expect(document.querySelector('[data-quota-weekly-bar]')!.getAttribute('data-level')).toBe('critical')
  })
})
