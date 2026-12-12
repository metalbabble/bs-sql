// Minimal stand-in for the `monaco-editor` API surface bs-sql uses.

export class Range {
  constructor(
    public startLineNumber: number,
    public startColumn: number,
    public endLineNumber: number,
    public endColumn: number
  ) {}
}

export interface FakeProvider {
  triggerCharacters?: string[]
  provideCompletionItems: (model: unknown, position: unknown) => { suggestions: { label: string; kind: number; detail?: string; insertText: string; sortText?: string; filterText?: string }[] }
}

export const providers: { language: string; provider: FakeProvider }[] = []
export const themes: Record<string, unknown> = {}

export const editor = {
  defineTheme: (name: string, theme: unknown): void => {
    themes[name] = theme
  }
}

export const languages = {
  CompletionItemKind: { Field: 1, Class: 2, Interface: 3, Function: 4, Keyword: 5 },
  registerCompletionItemProvider: (language: string, provider: FakeProvider): { dispose: () => void } => {
    providers.push({ language, provider })
    return { dispose: () => {} }
  }
}

export const KeyCode = { F5: 1, Enter: 2, KeyE: 3 }
export const KeyMod = { CtrlCmd: 1024 }
