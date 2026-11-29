import { useEffect, useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Extension, type Editor } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import Color from '@tiptap/extension-color';
import { TextStyle } from '@tiptap/extension-text-style';
import FontFamily from '@tiptap/extension-font-family';

const FontSize = Extension.create({
  name: 'kuroFontSize',
  addGlobalAttributes() {
    return [{
      types: ['textStyle'],
      attributes: {
        fontSize: {
          default: null,
          parseHTML: element => {
            const value = element.style.fontSize;
            return /^(?:[1-6][0-9]|7[0-2])px$/.test(value) ? value : null;
          },
          renderHTML: attributes => {
            const value = attributes.fontSize;
            return typeof value === 'string' && /^(?:[1-6][0-9]|7[0-2])px$/.test(value)
              ? { style: `font-size: ${value}` } : {};
          }
        }
      }
    }];
  }
});

// Mantiene marcas de escritura al continuar una palabra o abrir un párrafo.
// No interviene en undo/redo ni en la restauración de contenido desde Supabase.
const KeepTypingFormat = Extension.create({
  name: 'kuroKeepTypingFormat',
  addProseMirrorPlugins() {
    return [new Plugin({
      appendTransaction(transactions, oldState, newState) {
        if (!transactions.some(tr => tr.docChanged) ||
            transactions.some(tr => tr.getMeta('addToHistory') === false || tr.getMeta('history$') || tr.getMeta('paste') || tr.getMeta('uiEvent') === 'paste') ||
            !oldState.selection.empty || !newState.selection.empty ||
            newState.selection.from <= oldState.selection.from ||
            newState.doc.content.size < oldState.doc.content.size) return null;
        const before = oldState.storedMarks ?? oldState.selection.$from.marks();
        const after = newState.storedMarks ?? newState.selection.$from.marks();
        const remembered = before.filter(mark => ['textStyle', 'bold', 'italic', 'underline'].includes(mark.type.name));
        const missing = remembered.filter(mark => !after.some(current => current.type === mark.type));
        if (!missing.length) return null;
        return newState.tr.setStoredMarks([...after, ...missing]);
      }
    })];
  }
});

type Props = {
  elementId: string;
  content: string;
  editable?: boolean;
  onChange: (html: string) => void;
  onEditorReady: (id: string, editor: Editor | null) => void;
  onEditorStateChange: () => void;
};

function prepareContent(value: string): string {
  if (/^\s*<(p|h[1-6]|ul|ol|blockquote|div|pre)\b/i.test(value)) return value;
  const escaped = value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return escaped.split('\n').map(line => `<p>${line || '<br>'}</p>`).join('');
}

export default function RichTextEditor({
  elementId,
  content,
  editable = true,
  onChange,
  onEditorReady,
  onEditorStateChange
}: Props) {
  const onChangeRef = useRef(onChange);
  const onStateRef = useRef(onEditorStateChange);
  const lastEmittedRef = useRef<string | null>(null);
  onChangeRef.current = onChange;
  onStateRef.current = onEditorStateChange;

  const editor = useEditor({
    extensions: [StarterKit, TextStyle, Color, FontFamily, FontSize, KeepTypingFormat],
    content: prepareContent(content),
    editable,
    onUpdate: ({ editor }) => {
      const html = editor.getHTML();
      lastEmittedRef.current = html;
      onChangeRef.current(html);
    },
    onSelectionUpdate: () => onStateRef.current(),
    onTransaction: () => onStateRef.current(),
    editorProps: {
      attributes: {
        class: 'kuro-rich-text-content',
        spellcheck: 'true'
      }
    }
  });

  useEffect(() => {
    if (!editor) return;
    onEditorReady(elementId, editor);
    return () => onEditorReady(elementId, null);
  }, [editor, elementId, onEditorReady]);

  useEffect(() => {
    if (!editor) return;
    if (editor.isEditable !== editable) editor.setEditable(editable, false);
    if (editable) editor.commands.focus('end');
    else editor.commands.blur();
    onStateRef.current();
  }, [editor, editable]);

  useEffect(() => {
    if (!editor || content === lastEmittedRef.current) return;
    const prepared = prepareContent(content);
    if (editor.getHTML() !== prepared) {
      editor.chain().setContent(prepared, { emitUpdate: false })
        .command(({ tr }) => { tr.setMeta('addToHistory', false); return true; }).run();
    }
  }, [editor, content]);

  return (
    <div className="kuro-rich-text-editor" style={editable ? undefined : { pointerEvents: 'none', userSelect: 'none' }}>
      <EditorContent editor={editor} />
    </div>
  );
}
