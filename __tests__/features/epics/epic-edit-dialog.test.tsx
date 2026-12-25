/** @vitest-environment happy-dom */

import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('framer-motion', async () => (await import('../../helpers/framer-motion')).framerMotionMock())
vi.mock('@/features/color-palette/components/ColorPaletteField', () => ({ ColorPaletteField: () => null }))

import { EpicEditDialog } from '@/features/epics/components/dialogs/EpicEditDialog'
import type { EpicSummaryDto } from '@/features/epics/types'

const epic = { code: 'OPE-1', title: 'Campanhas', color: '#A78BFA', icon: 'star', columnName: 'Campanhas', execution: { mode: 'assisted', maxParallel: null, flow: null, state: 'idle' } } as unknown as EpicSummaryDto

function show(onSubmit = vi.fn()) {
  render(<EpicEditDialog epic={epic} open submitting={false} onSubmit={onSubmit} onClose={vi.fn()} />)
  return onSubmit
}

describe('EpicEditDialog', () => {
  it('cabe na altura da janela: só os campos rolam, com o título e as ações fora da rolagem', () => {
    show()
    expect(screen.getByRole('dialog').classList.contains('max-h-[90dvh]')).toBe(true)
    const body = screen.getByLabelText('Título').closest('.overflow-y-auto')
    expect(body).not.toBeNull()
    expect(body!.contains(screen.getByLabelText('Limite de tarefas em paralelo'))).toBe(true)
    expect(body!.contains(screen.getByRole('heading', { name: 'Editar o épico OPE-1' }))).toBe(false)
    expect(body!.contains(screen.getByRole('button', { name: 'Salvar' }))).toBe(false)
    expect(body!.contains(screen.getByRole('button', { name: 'Cancelar' }))).toBe(false)
  })

  it('o Salvar do rodapé fixo continua enviando o formulário', async () => {
    const onSubmit = show()
    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'Campanhas VTT' } })
    const save = screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement
    await waitFor(() => expect(save.disabled).toBe(false))
    fireEvent.click(save)
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Campanhas VTT' })))
  })
})
