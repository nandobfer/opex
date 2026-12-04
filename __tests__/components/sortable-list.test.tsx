/** @vitest-environment happy-dom */

import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { framerMotionMock } from '../helpers/framer-motion'

vi.mock('framer-motion', () => framerMotionMock())

import { SortableList } from '@/components/ui/sortable-list'
import { CategoriesEditor } from '@/features/engramind/components/integration/settings/CategoriesEditor'

/**
 * Lista reordenável compartilhada (OPE-256): alça acessível por linha, conteúdo de quem usa, bloqueio e a migração das
 * categorias do Engramind (mesmas linhas, alças e ações de antes).
 */

afterEach(() => cleanup())

describe('SortableList', () => {
  it('renderiza cada item com a própria alça (rótulo acessível) e o conteúdo de quem usa', () => {
    render(<SortableList items={['Um', 'Dois']} getId={(item) => item} onReorder={vi.fn()} handleLabel={(item) => `Arrastar ${item}`} className="lista" itemClassName="linha" renderItem={(item, { handle, index }) => <div>{handle}<span>{`${index + 1}. ${item}`}</span></div>} />)
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1. Um', '2. Dois'])
    expect(screen.getByRole('button', { name: 'Arrastar Dois' })).toBeTruthy()
    expect(screen.getAllByRole('listitem')[0]!.classList.contains('linha')).toBe(true)
  })

  it('bloqueada: as alças ficam desabilitadas', () => {
    render(<SortableList items={['Um']} getId={(item) => item} onReorder={vi.fn()} handleLabel={(item) => `Arrastar ${item}`} disabled renderItem={(item, { handle }) => <div>{handle}{item}</div>} />)
    expect((screen.getByRole('button', { name: 'Arrastar Um' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('CategoriesEditor sobre a lista compartilhada', () => {
  function Harness() {
    const [value, setValue] = useState([
      { key: 'CONSTRAINTS', label: 'Restrições', priority: 10 },
      { key: 'RULES', label: 'Regras', priority: 0 },
    ])
    return <CategoriesEditor id="cat" value={value} onChange={setValue} />
  }

  it('mantém alças, campos, remover e adicionar', () => {
    render(<Harness />)
    expect(screen.getByRole('button', { name: 'Arrastar a categoria 2' })).toBeTruthy()
    expect((screen.getByLabelText('Chave da categoria 1') as HTMLInputElement).value).toBe('CONSTRAINTS')
    fireEvent.click(screen.getByRole('button', { name: 'Remover a categoria 1' }))
    expect((screen.getByLabelText('Chave da categoria 1') as HTMLInputElement).value).toBe('RULES')
    expect(screen.queryByRole('button', { name: 'Remover a categoria 1' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Adicionar categoria/ }))
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })
})
