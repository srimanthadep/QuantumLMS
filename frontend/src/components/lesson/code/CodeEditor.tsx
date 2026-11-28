import { useEffect, useRef } from "react"
import { basicSetup, EditorView } from "codemirror"
import { indentWithTab } from "@codemirror/commands"
import { python } from "@codemirror/lang-python"
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language"
import { tags as t } from "@lezer/highlight"
import { Compartment, EditorState } from "@codemirror/state"
import { keymap } from "@codemirror/view"

/** Editor colours come from the app's tokens, so light and dark themes both work. */
const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "13px", backgroundColor: "var(--surface)", color: "var(--foreground)" },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "1.6" },
  ".cm-gutters": { backgroundColor: "var(--surface-2)", color: "var(--muted-foreground)", borderRight: "1px solid var(--border)" },
  ".cm-activeLine": { backgroundColor: "color-mix(in oklab, var(--foreground) 4%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "color-mix(in oklab, var(--foreground) 6%, transparent)", color: "var(--foreground)" },
  "&.cm-focused": { outline: "none" },
  ".cm-cursor": { borderLeftColor: "var(--primary)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "color-mix(in oklab, var(--primary) 22%, transparent) !important" },
})

/** The default syntax palette is a fixed light one (strings and docstrings in red); this one follows the app's colours. */
const syntax = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: "var(--primary)", fontWeight: "600" },
    { tag: [t.string, t.special(t.string)], color: "var(--success)" },
    { tag: [t.number, t.bool, t.null, t.atom], color: "var(--warning)" },
    { tag: [t.lineComment, t.blockComment, t.docString], color: "var(--subtle-foreground)", fontStyle: "italic" },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.variableName), t.className], color: "var(--info)" },
    { tag: [t.standard(t.variableName), t.self], color: "var(--info)" },
    { tag: [t.operator, t.punctuation, t.bracket], color: "var(--muted-foreground)" },
    { tag: t.invalid, color: "var(--danger)" },
  ]),
)

interface CodeEditorProps {
  value: string
  onChange?: (value: string) => void
  readOnly?: boolean
  /** Ctrl/Cmd + ' */
  onRun?: () => void
  /** Ctrl/Cmd + Enter */
  onSubmit?: () => void
  ariaLabel?: string
}

/** A Python code editor (CodeMirror 6): highlighting, line numbers, auto-indent, bracket matching, search. */
export default function CodeEditor({ value, onChange, readOnly = false, onRun, onSubmit, ariaLabel = "Code editor" }: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const handlers = useRef({ onChange, onRun, onSubmit })
  handlers.current = { onChange, onRun, onSubmit }
  const editable = useRef(new Compartment())

  useEffect(() => {
    if (!host.current) return
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          keymap.of([
            { key: "Mod-'", preventDefault: true, run: () => (handlers.current.onRun?.(), true) },
            { key: "Mod-Enter", preventDefault: true, run: () => (handlers.current.onSubmit?.(), true) },
            indentWithTab,
          ]),
          basicSetup,
          python(),
          indentUnit.of("    "),
          theme,
          syntax,
          editable.current.of([EditorView.editable.of(!readOnly), EditorState.readOnly.of(readOnly)]),
          EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) handlers.current.onChange?.(u.state.doc.toString())
          }),
        ],
      }),
    })
    view.current = v
    return () => v.destroy()
    // The editor is created once; value and readOnly changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Outside changes (reset, restoring a submission) replace the document.
  useEffect(() => {
    const v = view.current
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } })
  }, [value])
  useEffect(() => {
    view.current?.dispatch({ effects: editable.current.reconfigure([EditorView.editable.of(!readOnly), EditorState.readOnly.of(readOnly)]) })
  }, [readOnly])

  return <div ref={host} className="h-full min-h-0 overflow-hidden" />
}
