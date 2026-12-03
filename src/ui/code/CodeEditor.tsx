/**
 * Editor Monaco cargado en local (sin CDN, compatible con COOP/COEP). Se importa de forma
 * diferida: su código solo se descarga al abrir la pestaña "Código".
 */
import Editor, { loader, type OnMount } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import { useEffect, useRef } from 'react';
import type { Diagnostic } from '../../../firmware/build/prototypes';
import { ARDUINO_API, MICROPYTHON_API, type ApiEntry } from '../../firmware/apiDocs';

(self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = { getWorker: () => new EditorWorker() };
loader.config({ monaco });

let registered = false;
function registerLanguages() {
  if (registered) return;
  registered = true;
  monaco.editor.defineTheme('banco', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '6f7d7b', fontStyle: 'italic' },
      { token: 'keyword', foreground: '08788a', fontStyle: 'bold' },
      { token: 'string', foreground: '127d43' },
      { token: 'number', foreground: 'a8680a' },
    ],
    colors: {
      'editor.background': '#fbfcfa',
      'editor.lineHighlightBackground': '#eef3f0',
      'editorLineNumber.foreground': '#a3ada9',
      'editorGutter.background': '#f1f3ef',
    },
  });
  const provide = (lang: string, api: ApiEntry[]) => {
    monaco.languages.registerCompletionItemProvider(lang, {
      provideCompletionItems: (model, position) => {
        const word = model.getWordUntilPosition(position);
        const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
        return {
          suggestions: api.map((e) => ({
            label: e.name,
            kind:
              e.kind === 'class'
                ? monaco.languages.CompletionItemKind.Class
                : e.kind === 'method'
                  ? monaco.languages.CompletionItemKind.Method
                  : e.kind === 'constant'
                    ? monaco.languages.CompletionItemKind.Variable
                    : monaco.languages.CompletionItemKind.Function,
            detail: e.signature,
            documentation: { value: e.doc },
            insertText: e.insert,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            range,
          })),
        };
      },
    });
    monaco.languages.registerHoverProvider(lang, {
      provideHover: (model, position) => {
        const w = model.getWordAtPosition(position);
        const e = w && api.find((x) => x.name === w.word);
        if (!e) return null;
        return { contents: [{ value: `\`${e.signature}\`` }, { value: e.doc }] };
      },
    });
  };
  provide('python', MICROPYTHON_API);
  provide('cpp', ARDUINO_API);
}

export default function CodeEditor({
  value,
  language,
  diagnostics,
  errorLine,
  onChange,
}: {
  value: string;
  language: 'python' | 'cpp';
  diagnostics: Diagnostic[];
  errorLine?: number;
  onChange: (v: string) => void;
}) {
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const onMount: OnMount = (editor) => {
    editorRef.current = editor as unknown as monaco.editor.IStandaloneCodeEditor;
  };

  // Errores de compilación (Clang) o de ejecución (traceback) como marcas en el editor.
  useEffect(() => {
    const model = editorRef.current?.getModel();
    if (!model) return;
    const markers: monaco.editor.IMarkerData[] = diagnostics
      .filter((d) => d.file === 'sketch.ino')
      .map((d) => ({
        severity: d.severity === 'error' ? monaco.MarkerSeverity.Error : d.severity === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Info,
        message: d.message,
        startLineNumber: d.line,
        startColumn: d.column,
        endLineNumber: d.line,
        endColumn: d.column + 1,
      }));
    if (errorLine && !markers.length)
      markers.push({ severity: monaco.MarkerSeverity.Error, message: 'Error de ejecución en esta línea (ver el monitor serie).', startLineNumber: errorLine, startColumn: 1, endLineNumber: errorLine, endColumn: 200 });
    monaco.editor.setModelMarkers(model, 'esp32lab', markers);
  }, [diagnostics, errorLine, value]);

  return (
    <Editor
      height="100%"
      language={language}
      value={value}
      theme="banco"
      beforeMount={registerLanguages}
      onMount={onMount}
      onChange={(v) => onChange(v ?? '')}
      options={{
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 13,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        tabSize: language === 'python' ? 4 : 2,
        automaticLayout: true,
        renderLineHighlight: 'line',
        padding: { top: 8 },
      }}
    />
  );
}
