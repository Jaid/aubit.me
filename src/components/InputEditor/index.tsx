import type {MonacoApi, MonacoEditor} from '#src/lib/monaco.ts'
import type {SourceEdit} from '#src/lib/report/Finding.ts'
import type {InputIssue, ParseResult} from '#src/lib/report/index.ts'
import type {Ref} from 'react'

import {documentJsonSchema} from 'aubit-schema'
import Monacozen from 'monacozen'
import {useEffect, useImperativeHandle, useRef} from 'react'

import EditorBoundary from '#component/EditorBoundary'
import {useTheme} from '#src/hooks/useTheme.ts'
import {needsSyntaxOnlyEditor, registerBlockScalars, registerSafeYamlLanguage, safeYamlLanguage} from '#src/lib/editorSafety.ts'
import {revealEntry, revealRange, trackCaretPlacement} from '#src/lib/monaco.ts'

import css from './style.module.sass'

export type InputEditorHandle = {
  applyEdit: (source: string, edit: SourceEdit) => boolean
  /** selects a source range, for example of a diagnostic */
  reveal: (start: number, end: number) => void
  /** places the caret at an entry’s nearest edge, toggles to the other edge on repeated calls and briefly highlights the entry */
  revealEntry: (start: number, end: number) => void
}
const flashDuration = 700
type Props = {
  blockScalarLines?: ParseResult['blockScalarLines']
  disabled?: boolean
  issues: ReadonlyArray<InputIssue>
  language: 'json' | 'yaml'
  onChange: (value: string) => void
  onCursorOffsetChange?: (offset: number) => void
  ref?: Ref<InputEditorHandle>
  value: string
}

export default function InputEditor({value, language, disabled, issues, blockScalarLines, onChange, onCursorOffsetChange, ref}: Props) {
  const theme = useTheme()
  const syntaxOnly = needsSyntaxOnlyEditor(value)
  const editorLanguage = syntaxOnly ? safeYamlLanguage : language
  const editorRef = useRef<MonacoEditor | null>(null)
  const monacoRef = useRef<MonacoApi | null>(null)
  const scalars = useRef<ReturnType<typeof registerBlockScalars> | null>(null)
  const disposables = useRef<Array<{dispose: () => void}>>([])
  const cursorCallbackRef = useRef(onCursorOffsetChange)
  const flash = useRef<{
    clear: () => void
    timeout: ReturnType<typeof setTimeout>
  }>(undefined)
  const stopFlash = () => {
    if (flash.current) {
      clearTimeout(flash.current.timeout)
      flash.current.clear()
      flash.current = undefined
    }
  }
  useEffect(() => {
    cursorCallbackRef.current = onCursorOffsetChange
  }, [onCursorOffsetChange])
  useEffect(() => () => {
    stopFlash()
    for (const disposable of disposables.current) {
      disposable.dispose()
    }
    editorRef.current = null
  }, [])
  useImperativeHandle(ref, () => ({
    applyEdit: (source, edit) => {
      const editor = editorRef.current
      const model = editor?.getModel()
      if (!editor || model?.getValue() !== source) {
        return false
      }
      const from = model.getPositionAt(edit.start)
      const to = model.getPositionAt(edit.end)
      editor.pushUndoStop()
      const applied = editor.executeEdits('aubit-review', [{
        range: {
          startLineNumber: from.lineNumber,
          startColumn: from.column,
          endLineNumber: to.lineNumber,
          endColumn: to.column,
        },
        text: edit.text,
      }])
      editor.pushUndoStop()
      return applied
    },
    reveal: (start, end) => {
      if (editorRef.current) {
        revealRange(editorRef.current, start, end)
      }
    },
    revealEntry: (start, end) => {
      const editor = editorRef.current
      if (!editor) {
        return
      }
      const range = revealEntry(editor, start, end)
      stopFlash()
      if (!range) {
        return
      }
      const decorations = editor.createDecorationsCollection([{
        range,
        options: {
          className: css.flash,
          stickiness: monacoRef.current?.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      }])
      flash.current = {
        clear: () => decorations.clear(),
        timeout: setTimeout(stopFlash, flashDuration),
      }
    },
  }), [])
  const applyAnalysis = () => {
    const editor = editorRef.current
    const monaco = monacoRef.current
    const model = editor?.getModel()
    if (!monaco || !model) {
      return
    }
    scalars.current?.update(blockScalarLines)
    const markers = issues.filter(issue => (syntaxOnly || issue.source !== 'schema') && issue.location).map(issue => {
      const location = issue.location!
      const start = model.getPositionAt(location.start)
      const end = model.getPositionAt(Math.max(location.end, location.start + 1))
      return {
        severity: monaco.MarkerSeverity.Error,
        message: issue.message,
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: end.lineNumber,
        endColumn: end.column,
      }
    })
    monaco.editor.setModelMarkers(model, 'aubit-input', markers)
  }
  useEffect(applyAnalysis, [issues, syntaxOnly, blockScalarLines])
  const handleMount = (editor: MonacoEditor, monaco: MonacoApi) => {
    stopFlash()
    for (const disposable of disposables.current) {
      disposable.dispose()
    }
    editorRef.current = editor
    monacoRef.current = monaco
    scalars.current = registerBlockScalars(monaco, editor)
    disposables.current = [scalars.current, editor.onDidChangeCursorPosition(event => {
      const offset = editor.getModel()?.getOffsetAt(event.position)
      if (offset !== undefined) {
        cursorCallbackRef.current?.(offset)
      }
    }), trackCaretPlacement(editor)]
    applyAnalysis()
  }
  const handleChange = (next: string | undefined) => {
    const text = next ?? ''
    const model = editorRef.current?.getModel()
    if (model && monacoRef.current && needsSyntaxOnlyEditor(text)) {
      monacoRef.current.editor.setModelLanguage(model, safeYamlLanguage)
    }
    onChange(text)
  }
  return <div
    className={css.container} data-input-editor onPasteCapture={event => {
      // Switch before Monaco schedules language-service validation for the paste.
      if (needsSyntaxOnlyEditor(event.clipboardData.getData('text'))) {
        const model = editorRef.current?.getModel()
        if (model && monacoRef.current) {
          monacoRef.current.editor.setModelLanguage(model, safeYamlLanguage)
        }
      }
    }}
  >
    <EditorBoundary fallback={<div className={css.fallback}><p role='alert'>Monaco could not load. Your draft is available in this plain-text editor.</p><textarea aria-label='Aubit document input' readOnly={disabled} spellCheck={false} value={value} onChange={event => onChange(event.target.value)} /></div>}>
      <Monacozen
        key={syntaxOnly ? 'syntax-only' : 'schema-aware'} aria-label='Aubit document input' beforeMount={registerSafeYamlLanguage} dark={theme === 'dark'} language={editorLanguage} loading={<div className={css.loading}>Loading editor…</div>} monaco={{
          padding: {
            top: 10,
            bottom: 10,
          },
          wordWrap: 'on',
          'semanticHighlighting.enabled': true,
          tabSize: 2,
          scrollBeyondLastLine: false,
        }} path='file:///aubit-input' readOnly={disabled} schema={syntaxOnly ? undefined : documentJsonSchema} value={value} onChange={handleChange} onMount={handleMount}
      />
    </EditorBoundary>
    {syntaxOnly && <div className={css.serviceNote}>Syntax-only editor for oversized input. Bounded report validation remains active.</div>}
  </div>
}
