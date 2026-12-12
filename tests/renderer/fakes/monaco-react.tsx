// Stand-in for `@monaco-editor/react`: renders the text and hands a scriptable fake editor to onMount.
import { useEffect, useRef } from 'react'
import * as monaco from './monaco-editor'

export interface FakeSelection {
  startLineNumber: number
  text: string
}

export class FakeEditor {
  /** Set to false to make the next editors mount without a model. */
  static mountWithModel = true
  static next = 1
  value: string
  selection: FakeSelection | null = null
  commands: { key: number; run: () => void }[] = []
  decorations: { range: { startLineNumber: number } }[][] = []
  revealed: number[] = []
  position: { lineNumber: number; column: number } | null = null
  focused = 0
  hasModel = FakeEditor.mountWithModel
  private readonly id = `inmemory://model/${FakeEditor.next++}`
  readonly uri = { toString: () => this.id }

  constructor(value: string) {
    this.value = value
  }

  getModel(): unknown {
    if (!this.hasModel) return null
    return {
      uri: this.uri,
      getValue: () => this.value,
      getValueInRange: () => this.selection?.text ?? '',
      getWordUntilPosition: () => ({ startColumn: 1, endColumn: 1 })
    }
  }

  getSelection(): unknown {
    const s = this.selection
    return s ? { isEmpty: () => s.text === '', startLineNumber: s.startLineNumber } : null
  }

  addCommand(key: number, run: () => void): void {
    this.commands.push({ key, run })
  }

  /** Simulate pressing a bound key chord. */
  press(key: number): void {
    for (const c of this.commands) if (c.key === key) c.run()
  }

  focus(): void {
    this.focused++
  }

  createDecorationsCollection(ds: { range: { startLineNumber: number } }[]): { clear: () => void } {
    this.decorations.push(ds)
    return { clear: () => {} }
  }

  revealLineInCenter(line: number): void {
    this.revealed.push(line)
  }

  setPosition(p: { lineNumber: number; column: number }): void {
    this.position = p
  }
}

/** Every editor mounted, in order. Tests reset this in setup. */
export const editors: FakeEditor[] = []

interface Props {
  defaultValue?: string
  value?: string
  onMount?: (editor: FakeEditor, m: typeof monaco) => void
  options?: unknown
  defaultLanguage?: string
  theme?: string
}

export default function Editor({ defaultValue, value, onMount }: Props) {
  const ed = useRef<FakeEditor | null>(null)
  if (!ed.current) ed.current = new FakeEditor(value ?? defaultValue ?? '')
  useEffect(() => {
    editors.push(ed.current!)
    onMount?.(ed.current!, monaco)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return <pre data-testid="monaco">{value ?? defaultValue}</pre>
}

export const loader = { config: (_: unknown): void => {} }
