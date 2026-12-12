import type {MonacoApi, MonacoEditor} from './monaco.ts'
import type {ParseResult} from './report/index.ts'

import {inputByteLength, maxInputBytes} from './limits.ts'

export const safeYamlLanguage = 'aubit-yaml-syntax'

/** Monaco’s YAML tokenizer leaves a block on any change of indent, including deeper code. */
export function registerBlockScalars(monaco: MonacoApi, editor: MonacoEditor) {
  const changed = new monaco.Emitter<void>
  let blocks: ParseResult['blockScalarLines'] = []
  const provider = monaco.languages.registerDocumentRangeSemanticTokensProvider('yaml', {
    onDidChange: changed.event,
    getLegend: () => ({
      tokenTypes: ['string'],
      tokenModifiers: [],
    }),
    provideDocumentRangeSemanticTokens(model, range) {
      if (model !== editor.getModel()) {
        return
      }
      const tokens: Array<number> = []
      let previous = 0
      for (const [first, last] of blocks) {
        if (first > range.endLineNumber) {
          break
        }
        for (let line = Math.max(first, range.startLineNumber); line <= Math.min(last, range.endLineNumber); line++) {
          const length = model.getLineLength(line)
          if (!length) {
            continue
          }
          // Delta line, column, UTF-16 length, string token index and modifier mask.
          tokens.push(line - 1 - previous, 0, length, 0, 0)
          previous = line - 1
        }
      }
      return {data: Uint32Array.from(tokens)}
    },
  })
  return {
    update(lines?: ParseResult['blockScalarLines']) {
      if (blocks.length || lines?.length) {
        blocks = lines ?? []
        changed.fire()
      }
    },
    dispose() {
      provider.dispose()
      changed.dispose()
    },
  }
}

/** Oversized source bypasses Monaco's YAML service to avoid expensive background processing. */
export function needsSyntaxOnlyEditor(text: string) {
  return inputByteLength(text) > maxInputBytes
}

export function registerSafeYamlLanguage(monaco: MonacoApi) {
  if (monaco.languages.getLanguages().some(language => language.id === safeYamlLanguage)) {
    return
  }
  monaco.languages.register({id: safeYamlLanguage})
  monaco.languages.setMonarchTokensProvider(safeYamlLanguage, {
    defaultToken: '',
    tokenizer: {
      root: [
        [/#.*$/, 'comment'],
        [/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'/, 'string'],
        [/[&*][^\s,[\]{}]+/, 'type'],
        [/[\w\-.]+(?=\s*:)/, 'tag'],
        [/\b(?:false|null|true)\b/, 'keyword'],
        [/-?\b\d+(?:\.\d+)?\b/, 'number'],
        [/[,:>[\]{|}]/, 'delimiter'],
      ],
    },
  })
}
