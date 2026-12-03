import { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { supabase } from '../../lib/supabase';
import { uploadBookImage, resolveBookImage, isBookImageReference } from '../../services/bookImageService';
import type {
  ChangeEvent,
  CSSProperties,
  PointerEvent as ReactPointerEvent
} from 'react';

import {
  Type,
  ImagePlus,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Plus,
  ArrowUp,
  ArrowDown,
  BookOpen,
  FileText,
  Check,
  X,
  PanelsTopLeft,
  MoreHorizontal, Lock, Unlock
} from 'lucide-react';

import {
  getCloudBookPages,
  saveCloudBookPages,
  DEFAULT_PAPER
} from '../../services/bookService';

import type {
  BookElement,
  ImageCrop,
  BookPage,
  PaperSettings,
  PaperType,
  PaperColor,
  PaperSize
} from '../../services/bookService';

import '../../styles/kurotexEditorConsolidado.css';
import PageThumbnails from './PageThumbnails';
import RichTextEditor from './RichTextEditor';
import { getRecentColors, rememberColor } from '../../services/editorPreferencesService';

// La propiedad opcional se conserva en el JSON del libro, sin migración de registros.
type LockableElement = BookElement & { locked?: boolean };
const fullCrop: ImageCrop = { x: 0, y: 0, width: 1, height: 1 };
const cropOf = (element: BookElement): ImageCrop => {
  const c = element.crop;
  return c && [c.x,c.y,c.width,c.height].every(Number.isFinite) && c.x >= 0 && c.y >= 0 && c.width > 0 && c.height > 0 && c.x+c.width <= 1.000001 && c.y+c.height <= 1.000001 ? c : fullCrop;
};
const isLocked = (element?: BookElement) => (element as LockableElement | undefined)?.locked === true;

type Interaction = {
  id: string;
  mode: 'move' | 'resize' | 'frame' | 'crop';
  edge?: 'left' | 'right' | 'top' | 'bottom';
  pointerX: number;
  pointerY: number;
  startX: number;
  startY: number;
  startWidth: number;
  startHeight: number;
  pointerId: number;
  pageIndex: number;
  pageHeight: number;
  startCrop?: ImageCrop;
  textScale?: {
    editor: Editor;
    baseSize: number;
    runs: { from: number; to: number; size: number }[];
    min: number;
    max: number;
    last: number;
  };
};

type SaveStatus =
  | 'loading'
  | 'saving'
  | 'saved'
  | 'error';

    const PAGE_WIDTH = 600;
const REFERENCE_WIDTH = 960;
    

const PAPER_TYPES: {
  value: PaperType;
  label: string;
}[] = [
  { value: 'blank', label: 'Blanco' },
  { value: 'lined', label: 'Rayado' },
  { value: 'grid', label: 'Cuadriculado' },
  { value: 'dotted', label: 'Punteado' },
  { value: 'pink', label: 'Rosa pastel' },
  { value: 'cream', label: 'Crema' }
];

const PAPER_COLORS: {
  value: PaperColor;
  label: string;
  hex: string;
}[] = [
  {
    value: 'pink',
    label: 'Rosa',
    hex: '#fff3f8'
  },
  {
    value: 'white',
    label: 'Blanco',
    hex: '#ffffff'
  },
  {
    value: 'cream',
    label: 'Crema',
    hex: '#fff9ed'
  },
  {
    value: 'blue',
    label: 'Azul',
    hex: '#f1f7ff'
  }
];

const PAPER_SIZES: {
  value: PaperSize;
  label: string;
}[] = [
  { value: 'a4', label: 'A4 vertical' },
  { value: 'a5', label: 'A5 vertical' },
  { value: 'square', label: 'Cuadrado' }
];

function getPageHeight(size: PaperSize): number {
  switch (size) {
    case 'a4':
      return Math.round(PAGE_WIDTH * 297 / 210);
    case 'a5':
      return Math.round(PAGE_WIDTH * 210 / 148);
    case 'square':
      return PAGE_WIDTH;
  }
}

function getPaperStyle(
  settings: PaperSettings
): CSSProperties {
  const color =
    PAPER_COLORS.find(
      item => item.value === settings.color
    )?.hex ?? '#ffffff';

  let backgroundColor = color;
  let backgroundImage = 'none';
  let backgroundSize = 'auto';

  switch (settings.type) {
    case 'lined':
      backgroundImage =
        'repeating-linear-gradient(' +
        'to bottom,' +
        'transparent 0px,' +
        'transparent 27px,' +
        '#e9cbd9 28px,' +
        'transparent 29px)';
      break;

    case 'grid':
      backgroundImage =
        'linear-gradient(#ead8e2 1px, transparent 1px),' +
        'linear-gradient(90deg, #ead8e2 1px, transparent 1px)';
      backgroundSize = '24px 24px';
      break;

    case 'dotted':
      backgroundImage =
        'radial-gradient(#d6b3c5 1px, transparent 1px)';
      backgroundSize = '20px 20px';
      break;

    case 'pink':
      backgroundColor = '#ffe9f2';
      break;

    case 'cream':
      backgroundColor = '#fff4dd';
      break;

    default:
      break;
  }

  return {
    backgroundColor,
    backgroundImage,
    backgroundSize,
    aspectRatio:
      `${PAGE_WIDTH} / ${getPageHeight(settings.size)}`
  };
}

function newPage(
  paper: PaperSettings = DEFAULT_PAPER
): BookPage {
  return {
    id: crypto.randomUUID(),
    elements: [],
    paper: { ...paper }
  };
}


// Mide el marco con el ancho propuesto sin alterar el editor activo.
// El clon conserva las fuentes, los párrafos y el padding reales del CSS.
function measureTextFrameHeight(frame: HTMLElement, width: number, scale: number): number {
  if (!scale || !frame.parentElement) return 0;
  const clone = frame.cloneNode(true) as HTMLElement;
  clone.removeAttribute('data-kuro-text-frame');
  clone.classList.remove('is-selected');
  clone.setAttribute('aria-hidden', 'true');
  clone.querySelectorAll('[role="button"], .kuro-resize-handle').forEach(node => node.remove());
  Object.assign(clone.style, {
    position: 'absolute', left: '0', top: '0', width: `${width * scale}px`,
    height: 'auto', minHeight: '0', maxHeight: 'none', minWidth: '0',
    visibility: 'hidden', pointerEvents: 'none', overflow: 'visible', zIndex: '-1'
  });
  clone.querySelectorAll<HTMLElement>(
    '.kuro-text-container, .kuro-rich-text-editor, .kuro-rich-text-editor > div, .kuro-rich-text-content'
  ).forEach(node => {
    node.style.setProperty('height', 'auto', 'important');
    node.style.setProperty('min-height', '0', 'important');
    node.style.setProperty('max-height', 'none', 'important');
    node.style.setProperty('overflow', 'visible', 'important');
    node.style.setProperty('position', 'relative', 'important');
    node.style.setProperty('justify-content', 'flex-start', 'important');
  });
  frame.parentElement.appendChild(clone);
  try {
    const content = clone.querySelector<HTMLElement>('.kuro-rich-text-content');
    if (!content) return 0;
    const rect = clone.getBoundingClientRect();
    const textRect = content.getBoundingClientRect();
    const parent = frame.parentElement;
    const displayScale = parent.offsetWidth ? parent.getBoundingClientRect().width / parent.offsetWidth : 1;
    const visual = displayScale || 1;
    const needed = Math.max(rect.height / visual, clone.scrollHeight,
      (textRect.bottom - rect.top) / visual + Math.max(0, content.scrollHeight - content.clientHeight));
    return Math.ceil(needed / scale + 2);
  } finally {
    clone.remove();
  }
}

/**
 * Mide el contenido real de Tiptap y sincroniza la altura del cuadro
 * en coordenadas de la página (600 unidades), incluso en pantallas móviles.
 */
function AutoGrowTextBox({
  element,
  pageHeight,
  pageRef,
  onChange,
  onSizeChange,
  onSelect,
  editable,
  onEditorReady,
  onEditorStateChange
}: {
  element: BookElement;
  pageHeight: number;
  pageRef: React.RefObject<HTMLDivElement | null>;
  onChange: (html: string) => void;
  onSizeChange: (width: number, height: number) => void;
  onSelect: () => void;
  editable: boolean;
  onEditorReady: (id: string, editor: Editor | null) => void;
  onEditorStateChange: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Crece si el texto no cabe, incluso al cambiar fuente o ancho fuera de edición.
  // No reduce las dimensiones elegidas manualmente.
  const sizeChangeRef = useRef(onSizeChange);
  sizeChangeRef.current = onSizeChange;
  const measuredInput = useRef({ content: element.content, width: element.width, style: element.textStyle });
  useEffect(() => {
    const previous = measuredInput.current;
    if (previous.content === element.content && previous.width === element.width && previous.style === element.textStyle) return;
    if (isLocked(element)) return;
    const animation = requestAnimationFrame(() => {
      const frame = containerRef.current?.closest<HTMLElement>('.kuro-element');
      const scale = (pageRef.current?.clientWidth ?? PAGE_WIDTH) / PAGE_WIDTH;
      if (!frame || !scale) return;
      measuredInput.current = { content: element.content, width: element.width, style: element.textStyle };
      const needed = measureTextFrameHeight(frame, element.width, scale);
      const height = Math.min(pageHeight - element.y, Math.max(element.height, needed));
      if (height > element.height + 1) sizeChangeRef.current(element.width, height);
    });
    return () => cancelAnimationFrame(animation);
  }, [element.content, element.width, element.height, element.y, element.textStyle, pageHeight, pageRef, editable]);

  return (
    <div
      ref={containerRef}
      className="kuro-text-container kuro-auto-grow-text"
      style={{
        fontFamily: element.textStyle?.fontFamily ?? 'Arial, sans-serif',
        fontSize: `${element.textStyle?.fontSize ?? 16}px`,
        fontWeight: element.textStyle?.bold ? 700 : 400,
        fontStyle: element.textStyle?.italic ? 'italic' : 'normal',
        textDecoration: element.textStyle?.underline ? 'underline' : 'none',
        color: element.textStyle?.color ?? '#514750'
      }}
      onPointerDown={event => {
        if (editable) {
          event.stopPropagation();
          onSelect();
        }
      }}
    >
      <RichTextEditor
        elementId={element.id}
        content={element.content}
        editable={editable}
        onChange={onChange}
        onEditorReady={onEditorReady}
        onEditorStateChange={onEditorStateChange}
      />
    </div>
  );
}

type BookEditorProps = {
  bookId?: string;
  ownerId?: string;
};

export default function BookEditor({
  bookId = 'demo-book',
  ownerId
}: BookEditorProps) {

  const [pages, setPages] = useState<BookPage[]>([
    newPage()
  ]);

  const [pageIndex, setPageIndex] = useState(0);
  const [mobilePagesOpen, setMobilePagesOpen] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);

  const [selectedId, setSelectedId] = useState<
    string | null
  >(null);

  const clipboardInsideRef = useRef(false);
  const [copiedText, setCopiedText] = useState<BookElement | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [recentColors, setRecentColors] = useState<string[]>([]);
  const [colorError, setColorError] = useState('');
  const [colorDraft, setColorDraft] = useState('#e87ab1');
  const colorQueue = useRef<Promise<void>>(Promise.resolve());
  const colorGeneration = useRef(0);
  const lastTap = useRef<{ id: string; time: number; x: number; y: number } | null>(null);
  const [paperPanelOpen, setPaperPanelOpen] =
    useState(false);

  const [bookLoaded, setBookLoaded] = useState(false);
  const ownerRef = useRef<string | null>(null);
  const savedPagesRef = useRef<BookPage[] | null>(null);
  const pendingSaveRef = useRef<(() => void) | null>(null);
  const [retry, setRetry] = useState(0);
  const [saveError, setSaveError] = useState('');

  const [saveStatus, setSaveStatus] =
    useState<SaveStatus>('loading');

  const pageRef = useRef<HTMLDivElement>(null);
  const canvasViewportRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [horizontalPosition, setHorizontalPosition] = useState(50);
  useEffect(() => {
    const node = canvasViewportRef.current;
    if (!node) return;
    const measure = () => setViewportWidth(node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const fitScale = viewportWidth > 0 ? viewportWidth / REFERENCE_WIDTH : 1;
  const visualScale = fitScale * zoom;
  // Desplazamiento exclusivamente visual. No se guarda en el libro.
  const visualPageWidth = REFERENCE_WIDTH * visualScale;
  const freeWidth = viewportWidth - visualPageWidth;
  const horizontalTravel = freeWidth > 1
    ? freeWidth
    : Math.max(Math.abs(freeWidth), viewportWidth * .30);
  const horizontalOffset = viewportWidth > 0
    ? freeWidth / 2 + (horizontalPosition / 100 - .5) * horizontalTravel
    : 0;
  const editorRootRef = useRef<HTMLElement>(null);

  const interactionRef = useRef<Interaction | null>(
    null
  );

  const saveQueueRef = useRef<Promise<void>>(
    Promise.resolve()
  );

  // Los editores viven dentro de cada cuadro, pero el menú se muestra arriba.
  const [editors, setEditors] = useState<Map<string, Editor>>(() => new Map());
  const [, refreshFormat] = useState(0);

  const registerEditor = useCallback((id: string, editor: Editor | null) => {
    setEditors(previous => {
      if (editor ? previous.get(id) === editor : !previous.has(id)) return previous;
      const next = new Map(previous);
      if (editor) next.set(id, editor);
      else next.delete(id);
      return next;
    });
  }, []);

  const refreshToolbar = useCallback(() => {
    refreshFormat(previous => previous + 1);
  }, []);

  // Las URLs firmadas existen solo para la visualización, nunca en las páginas guardadas.
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [imageUploadBusy, setImageUploadBusy] = useState(false);
  const imageReferencesKey = JSON.stringify([...new Set(pages.flatMap(page => page.elements
    .filter(item => item.type === 'image' && isBookImageReference(item.content))
    .map(item => item.content)))].sort());
  useEffect(() => {
    const uid = ownerRef.current;
    if (!bookLoaded || !uid) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const references: string[] = JSON.parse(imageReferencesKey);
    const load = async () => {
      const entries = await Promise.all(references.map(async reference => {
        try { return [reference, await resolveBookImage(reference, uid)] as const; }
        catch (error) { console.error('No se pudo abrir una imagen privada:', error); return [reference, ''] as const; }
      }));
      if (!active) return;
      setImageUrls(Object.fromEntries(entries));
      timer = setTimeout(load, entries.some(([, url]) => !url) ? 15000 : 45 * 60 * 1000);
    };
    void load();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [imageReferencesKey, bookLoaded, bookId, ownerId]);
  const imageSource = (content: string) => isBookImageReference(content) ? imageUrls[content] || undefined : content;
  // Copia derivada para las miniaturas; no modificar el estado persistente.
  const thumbnailPages = pages.map(page => ({ ...page, elements: page.elements.map(item =>
    item.type === 'image' ? { ...item, content: imageSource(item.content) ?? '' } : item) }));

  const currentPage = pages[pageIndex];

  const paper: PaperSettings =
    currentPage.paper ?? DEFAULT_PAPER;

  const pageHeight = getPageHeight(paper.size);

  // Recuperar el libro guardado.
  useEffect(() => {
    let active = true;

    async function loadSavedBook() {
      try {
        const { data, error } = await supabase.auth.getUser();
        if (error || !data.user || (ownerId && data.user.id !== ownerId)) {
          throw new Error('La sesión cambió. Vuelve a abrir el cuaderno.');
        }
        const userId = data.user.id;
        const savedPages = await getCloudBookPages(bookId, userId);
        if (savedPages === null) throw new Error('No existe este mini libro en tu cuenta.');

        if (!active) return;

        ownerRef.current = userId;
        const initialPages = savedPages.length ? savedPages : [newPage()];
        savedPagesRef.current = initialPages;
        setPages(initialPages);
        setPageIndex(0);
        setSaveError('');

        setSaveStatus('saved');
        setBookLoaded(true);
      } catch (error) {
        console.error(
          'Error al cargar el libro:',
          error
        );

        if (active) {
          setSaveError('No se pudo cargar el cuaderno privado. Vuelve a abrirlo.');
          setSaveStatus('error');
        }
      }
    }

    setCopiedText(null);
    void loadSavedBook();

    return () => {
      active = false;
    };
  }, [bookId, ownerId]);

  useEffect(() => {
    const generation = ++colorGeneration.current;
    setRecentColors([]);
    setColorError('');
    const uid = ownerRef.current;
    if (bookLoaded && uid) {
      void getRecentColors(uid).then(colors => {
        if (generation === colorGeneration.current) setRecentColors(colors);
      }).catch(() => {
        if (generation === colorGeneration.current) setColorError('No se pudieron cargar los colores recientes.');
      });
    }
    return () => { colorGeneration.current++; };
  }, [bookLoaded, bookId, ownerId]);

  useEffect(() => {
    if (editingId !== selectedId) setEditingId(null);
  }, [editingId, selectedId]);

  // Al cambiar la selección, eliminar únicamente el cuadro de texto anterior
  // si no contiene caracteres visibles. No eliminar imágenes ni cuadros activos.
  const previousSelectionRef = useRef<string | null>(null);
  useEffect(() => {
    const previousId = previousSelectionRef.current;
    previousSelectionRef.current = selectedId;
    if (!previousId || previousId === selectedId || !bookLoaded) return;

    setPages(previous => {
      let changed = false;
      const next = previous.map(page => {
        const elements = page.elements.filter(element => {
          if (element.id !== previousId || element.type !== 'text') return true;
          const document = new DOMParser().parseFromString(element.content, 'text/html');
          const text = (document.body.textContent ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
          return text.length > 0;
        });
        if (elements.length === page.elements.length) return page;
        changed = true;
        return { ...page, elements };
      });
      return changed ? next : previous;
    });
  }, [selectedId, bookLoaded]);

  // Guardar únicamente cambios reales, en orden y con el propietario capturado.
  useEffect(() => {
    const userId = ownerRef.current;
    if (!bookLoaded || !userId || pages === savedPagesRef.current) return;
    setSaveStatus('saving');
    setSaveError('');
    let active = true;
    let queued = false;
    const snapshot = pages;
    const enqueue = () => {
      if (queued) return;
      queued = true;
      if (pendingSaveRef.current === enqueue) pendingSaveRef.current = null;
      const nextSave = saveQueueRef.current.catch(() => undefined).then(async () => {
        await saveCloudBookPages(bookId, snapshot, userId);
        savedPagesRef.current = snapshot;
      });
      saveQueueRef.current = nextSave;
      void nextSave.then(() => {
        if (active) setSaveStatus('saved');
      }, error => {
        console.error('Error al guardar:', error);
        if (active) {
          setSaveError(error instanceof Error ? error.message : 'No se pudieron guardar los cambios.');
          setSaveStatus('error');
        }
      });
    };
    pendingSaveRef.current = enqueue;
    const timeout = window.setTimeout(enqueue, 700);
    return () => {
      active = false;
      window.clearTimeout(timeout);

    };
  }, [pages, bookLoaded, bookId, retry]);

  useEffect(() => () => { pendingSaveRef.current?.(); }, []);

  useEffect(() => {
    if (!bookLoaded || saveStatus === 'saved') return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [bookLoaded, saveStatus]);

  const updatePage = (
    updater: (page: BookPage) => BookPage
  ) => {
    setPages(previous =>
      previous.map((page, index) =>
        index === pageIndex
          ? updater(page)
          : page
      )
    );
  };

  const updatePaper = (
    changes: Partial<PaperSettings>
  ) => {
    updatePage(page => ({
      ...page,
      paper: {
        ...DEFAULT_PAPER,
        ...page.paper,
        ...changes
      }
    }));
  };

  const applyPaperToAll = () => {
    setPages(previous =>
      previous.map(page => ({
        ...page,
        paper: { ...paper }
      }))
    );
  };

  const updateElement = (
    id: string,
    changes: Partial<BookElement>
  ) => {
    updatePage(page => ({
      ...page,
      elements: page.elements.map(element =>
        element.id === id && !isLocked(element)
          ? { ...element, ...changes }
          : element
      )
    }));
  };

  const addText = (preset: 'normal' | 'title' | 'subtitle' = 'normal') => {
    const element: BookElement = {
      id: crypto.randomUUID(),
      type: 'text',
      x: 60,
      y: 70,
      width: preset === 'title' ? 160 : preset === 'subtitle' ? 140 : 110,
      height: preset === 'title' ? 48 : preset === 'subtitle' ? 36 : 24,
      content: '',
      textStyle: {
        variant: preset,
        fontFamily: "'Comic Sans MS', cursive",
        fontSize: preset === 'title' ? 32 : preset === 'subtitle' ? 23 : 16,
        color: '#514750',
        bold: preset !== 'normal'
      }
    };

    updatePage(page => ({
      ...page,
      elements: [...page.elements, element]
    }));

    setSelectedId(element.id);
    setEditingId(element.id);
  };

  const addImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    const uid = ownerRef.current;
    if (!file || !uid || !bookLoaded || imageUploadBusy) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      alert('Selecciona una imagen JPG, PNG o WebP.'); return;
    }
    if (file.size > 20 * 1024 * 1024) { alert('La imagen original no puede superar los 20 MB.'); return; }
    const targetPageId = currentPage.id;
    const localUrl = URL.createObjectURL(file);
    setImageUploadBusy(true);
    try {
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('No se pudo leer la imagen.'));
        image.src = localUrl;
      });
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('Imagen vacía.');
      const scale = Math.min(1, 240 / image.naturalWidth, 240 / image.naturalHeight);
      const content = await uploadBookImage(file, bookId, uid, 'page');
      if (ownerRef.current !== uid || !editorRootRef.current) return;
      const element: BookElement = { id: crypto.randomUUID(), type: 'image', x: 90, y: 120,
        width: image.naturalWidth * scale, height: image.naturalHeight * scale, content };
      setPages(previous => previous.map(page => page.id === targetPageId
        ? { ...page, elements: [...page.elements, element] } : page));
      setSelectedId(element.id);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : 'No se pudo subir la imagen.');
    } finally {
      URL.revokeObjectURL(localUrl);
      setImageUploadBusy(false);
    }
  };

  const deleteSelected = () => {
    if (!selectedId || isLocked(currentPage.elements.find(element => element.id === selectedId))) return;

    updatePage(page => ({
      ...page,
      elements: page.elements.filter(
        element => element.id !== selectedId
      )
    }));

    setEditingId(null);
    setSelectedId(null);
  };

  // Control de capas.
  const moveLayer = (
    direction: 'forward' | 'backward'
  ) => {
    if (!selectedId || isLocked(currentPage.elements.find(element => element.id === selectedId))) return;

    updatePage(page => {
      const elements = [...page.elements];

      const index = elements.findIndex(
        element => element.id === selectedId
      );

      if (index === -1) return page;

      const target =
        direction === 'forward'
          ? index + 1
          : index - 1;

      if (
        target < 0 ||
        target >= elements.length
      ) {
        return page;
      }

      [elements[index], elements[target]] = [
        elements[target],
        elements[index]
      ];

      return {
        ...page,
        elements
      };
    });
  };

  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  // Mover el mismo elemento, sin duplicarlo ni cambiar la fuente o el tamaño.
  const transferText = useCallback((sourceIndex: number, id: string, targetId: string, originalPosition: { x: number; y: number }) => {
    const latest = pagesRef.current;
    const source = latest[sourceIndex];
    const targetIndex = latest.findIndex(page => page.id === targetId);
    const target = latest[targetIndex];
    const element = source?.elements.find(item => item.id === id && item.type === 'text');
    if (!source || !target || !element || isLocked(element) || source.id === target.id) return;
    const height = getPageHeight((target.paper ?? DEFAULT_PAPER).size);
    if (element.height > height || element.width > PAGE_WIDTH) {
      alert('El cuadro es demasiado grande para la página de destino. Ajusta su tamaño primero.');
      return;
    }
    setPages(previous => {
      const item = previous.find(page => page.id === source.id)?.elements.find(item => item.id === id);
      if (!item || isLocked(item) || !previous.some(page => page.id === targetId)) return previous;
      const moved = { ...item, x: Math.max(0, Math.min(originalPosition.x, PAGE_WIDTH - item.width)),
        y: Math.max(0, Math.min(originalPosition.y, height - item.height)) };
      return previous.map(page => page.id === source.id ? { ...page, elements: page.elements.filter(item => item.id !== id) }
        : page.id === targetId ? { ...page, elements: [...page.elements, moved] } : page);
    });
    setEditingId(null);
    setPageIndex(targetIndex);
    setSelectedId(id);
    setMobilePagesOpen(false);
  }, []);

  // El gesto se escucha a nivel de ventana: funciona incluso cuando el dedo
  // sale del botón o el navegador cambia el objetivo de los eventos.
  useEffect(() => {
    let highlighted: HTMLElement | null = null;
    const clearHighlight = () => {
      highlighted?.removeAttribute('data-kuro-drop-hover');
      highlighted = null;
    };
    const findPageTarget = (event: PointerEvent, interaction: Interaction) => {
      if (interaction.mode !== 'move' || Math.hypot(event.clientX - interaction.pointerX, event.clientY - interaction.pointerY) < 8) return null;
      const latest = pagesRef.current;
      const element = latest[interaction.pageIndex]?.elements.find(item => item.id === interaction.id);
      if (!element || element.type !== 'text' || isLocked(element)) return null;
      const panel = editorRootRef.current?.querySelector('#kuro-pages-panel');
      const thumbnail = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.kuro-thumbnail');
      if (!panel || !thumbnail || !panel.contains(thumbnail)) return null;
      const thumbnails = Array.from(panel.querySelectorAll('.kuro-thumbnail'));
      const index = thumbnails.indexOf(thumbnail);
      const page = latest[index];
      if (!page || index === interaction.pageIndex) return null;
      return { thumbnail, pageId: page.id };
    };
    const handlePointerMove = (event: PointerEvent) => {
      const interaction = interactionRef.current;
      if (!interaction || event.pointerId !== interaction.pointerId) return;
      const destination = findPageTarget(event, interaction);
      if (highlighted !== (destination?.thumbnail ?? null)) {
        clearHighlight();
        if (destination) {
          highlighted = destination.thumbnail;
          highlighted.setAttribute('data-kuro-drop-hover', 'true');
        }
      }
      if (destination) {
        if (event.cancelable) event.preventDefault();
        return;
      }

      if (event.cancelable) event.preventDefault();
      const pageWidth = pageRef.current?.clientWidth ?? PAGE_WIDTH;
      const scale = pageWidth / PAGE_WIDTH;
      if (!scale) return;
      const pointerScale = (pageRef.current?.getBoundingClientRect().width ?? pageWidth) / PAGE_WIDTH;
      if (!pointerScale) return;
      const deltaX = (event.clientX - interaction.pointerX) / pointerScale;
      const deltaY = (event.clientY - interaction.pointerY) / pointerScale;

      // Escalar desde las medidas originales, no desde el movimiento anterior.
      const text = interaction.textScale;
      let textFactor: number | undefined;
      if (interaction.mode === 'resize' && text) {
        const w = Math.max(1, interaction.startWidth);
        const h = Math.max(1, interaction.startHeight);
        const requested = 1 + (deltaX * w + deltaY * h) / (w * w + h * h);
        textFactor = Math.max(text.min, Math.min(text.max, requested));
        if (textFactor === text.last) return;
        text.last = textFactor;
        const editor = text.editor;
        if (editor.isDestroyed) return;
        const markType = editor.schema.marks.textStyle;
        if (!markType) return;
        const tr = editor.state.tr;
        for (const run of text.runs) {
          const size = `${Math.max(10, Math.min(72, Math.round(run.size * textFactor)))}px`;
          const attrs = editor.state.doc.resolve(run.from).nodeAfter?.marks.find(mark => mark.type === markType)?.attrs ?? {};
          tr.addMark(run.from, run.to, markType.create({ ...attrs, fontSize: size }));
        }
        if (tr.docChanged) editor.view.dispatch(tr);
      }

      let frameGeometry: { x: number; y: number; width: number; height: number } | undefined;
      if (interaction.mode === 'frame') {
        const { startX: sx, startY: sy, startWidth: sw, startHeight: sh } = interaction;
        const frame = Array.from(pageRef.current?.querySelectorAll<HTMLElement>('[data-kuro-text-frame]') ?? [])
          .find(node => node.dataset.kuroTextFrame === interaction.id);
        if (!frame) return;
        const right = sx + sw, bottom = sy + sh;
        const minW = Math.min(24, sw);
        let x = sx, y = sy, width = sw, height = sh;
        const required = (w: number) => Math.max(20, measureTextFrameHeight(frame, w, scale));
        if (interaction.edge === 'left' || interaction.edge === 'right') {
          const maxW = interaction.edge === 'left' ? right : PAGE_WIDTH - sx;
          const requested = Math.max(minW, Math.min(maxW,
            Math.round(sw + (interaction.edge === 'left' ? -deltaX : deltaX))));
          width = requested;
          // Un ancho menor puede crear nuevas líneas. No permitimos que se oculten.
          if (requested < sw && required(requested) > sh) {
            let low = requested, high = sw;
            if (required(high) <= sh) {
              while (high - low > 1) {
                const middle = Math.floor((low + high) / 2);
                if (required(middle) <= sh) high = middle;
                else low = middle;
              }
            }
            width = high;
          }
          if (interaction.edge === 'left') x = right - width;
          height = Math.min(interaction.pageHeight - sy, Math.max(sh, required(width)));
        } else {
          const minH = required(sw);
          if (interaction.edge === 'top') {
            y = Math.max(0, Math.min(bottom - Math.min(bottom, minH), Math.round(sy + deltaY)));
            height = bottom - y;
          } else {
            height = Math.max(Math.min(interaction.pageHeight - sy, minH),
              Math.min(interaction.pageHeight - sy, Math.round(sh + deltaY)));
          }
        }
        frameGeometry = { x, y, width, height };
      }

      setPages(previous => previous.map((page, index) => {
        if (index !== interaction.pageIndex) return page;
        let changed = false;
        const elements = page.elements.map(item => {
          if (item.id !== interaction.id || isLocked(item)) return item;
          if (interaction.mode === 'crop' && item.type === 'image' && interaction.startCrop) {
            const c = interaction.startCrop;
            const sw = interaction.startWidth, sh = interaction.startHeight;
            const sx = interaction.startX, sy = interaction.startY;
            if (sw <= 0 || sh <= 0) return item;
            const px = sw / c.width, py = sh / c.height;
            const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
            const minW = Math.min(sw, 24), minH = Math.min(sh, 24);
            let l = 0, r = sw, t = 0, b = sh;
            if (interaction.edge === 'left') l = clamp(deltaX, Math.max(-c.x*px, -sx), sw-minW);
            if (interaction.edge === 'right') r = clamp(sw+deltaX, minW, Math.min((1-c.x)*px, PAGE_WIDTH-sx));
            if (interaction.edge === 'top') t = clamp(deltaY, Math.max(-c.y*py, -sy), sh-minH);
            if (interaction.edge === 'bottom') b = clamp(sh+deltaY, minH, Math.min((1-c.y)*py, interaction.pageHeight-sy));
            const width = r-l, height = b-t;
            const x = sx+l, y = sy+t;
            const cx = clamp(c.x+l/px,0,1), cy = clamp(c.y+t/py,0,1);
            const crop = { x: cx, y: cy, width: Math.min(1-cx,width/px), height: Math.min(1-cy,height/py) };
            if (x === item.x && y === item.y && width === item.width && height === item.height) return item;
            changed = true;
            return { ...item, x, y, width, height, crop };
          }
          if (interaction.mode === 'move') {
            const x = Math.max(0, Math.min(PAGE_WIDTH - item.width,
              Math.round(interaction.startX + deltaX)));
            const y = Math.max(0, Math.min(interaction.pageHeight - item.height,
              Math.round(interaction.startY + deltaY)));
            if (x === item.x && y === item.y) return item;
            changed = true;
            return { ...item, x, y };
          }
          if (interaction.mode === 'frame' && item.type === 'text') {
            if (!frameGeometry) return item;
            const { x, y, width, height } = frameGeometry;
            if (x === item.x && y === item.y && width === item.width && height === item.height) return item;
            changed = true;
            return { ...item, x, y, width, height };
          }
          let width: number;
          let height: number;
          if (item.type === 'image') {
            const w = Math.max(1, interaction.startWidth);
            const h = Math.max(1, interaction.startHeight);
            const maxScale = Math.max(0.001, Math.min(
              (PAGE_WIDTH - interaction.startX) / w,
              (interaction.pageHeight - interaction.startY) / h
            ));
            const minScale = Math.min(maxScale, 24 / Math.max(w, h));
            const requestedScale = 1 + (deltaX * w + deltaY * h) / (w * w + h * h);
            const scale = Math.max(minScale, Math.min(maxScale, requestedScale));
            width = w * scale;
            height = h * scale;
          } else if (text && textFactor !== undefined) {
            const width = interaction.startWidth * textFactor;
            const height = interaction.startHeight * textFactor;
            const fontSize = Math.max(10, Math.min(72, Math.round(text.baseSize * textFactor)));
            const textStyle = item.textStyle ?? {
              variant: 'normal' as const, fontFamily: 'Arial, sans-serif',
              fontSize: 16, color: '#514750', bold: false
            };
            changed = true;
            return { ...item, width, height, textStyle: { ...textStyle, fontSize } };
          } else {
            width = Math.max(80, Math.min(PAGE_WIDTH - interaction.startX,
              Math.round(interaction.startWidth + deltaX)));
            height = Math.max(50, Math.min(interaction.pageHeight - interaction.startY,
              Math.round(interaction.startHeight + deltaY)));
          }
          if (width === item.width && height === item.height) return item;
          changed = true;
          return { ...item, width, height };
        });
        return changed ? { ...page, elements } : page;
      }));
    };

    const handlePointerEnd = (event: PointerEvent) => {
      const interaction = interactionRef.current;
      if (interaction?.pointerId !== event.pointerId) return;
      interactionRef.current = null;
      const destination = event.type === 'pointerup' ? findPageTarget(event, interaction) : null;
      clearHighlight();
      if (destination) {
        transferText(interaction.pageIndex, interaction.id, destination.pageId, { x: interaction.startX, y: interaction.startY });
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { capture: true, passive: false });
    window.addEventListener('pointerup', handlePointerEnd, true);
    window.addEventListener('pointercancel', handlePointerEnd, true);
    return () => {
      clearHighlight();
      window.removeEventListener('pointermove', handlePointerMove, true);
      window.removeEventListener('pointerup', handlePointerEnd, true);
      window.removeEventListener('pointercancel', handlePointerEnd, true);
    };
  }, [transferText]);

  const startInteraction = (
    event: ReactPointerEvent<HTMLDivElement>,
    element: BookElement,
    mode: 'move' | 'resize' | 'frame' | 'crop',
    edge?: Interaction['edge']
  ) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (isLocked(element)) {
      setEditingId(null);
      setSelectedId(element.id);
      return;
    }

    // Sacar el foco del editor impide que el teclado se vuelva a abrir.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement &&
        (focused.isContentEditable || focused.closest('.kuro-rich-text-editor'))) {
      focused.blur();
    }

    let textScale: Interaction['textScale'];
    if (mode === 'resize' && element.type === 'text') {
      const editor = editors.get(element.id);
      if (!editor || editor.isDestroyed) return;
      const baseSize = element.textStyle?.fontSize ?? 16;
      const runs: { from: number; to: number; size: number }[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (!node.isText) return;
        const raw = node.marks.find(mark => mark.type.name === 'textStyle')?.attrs.fontSize;
        const parsed = typeof raw === 'string' ? Number.parseFloat(raw) : baseSize;
        runs.push({ from: pos, to: pos + node.nodeSize, size: Number.isFinite(parsed) && parsed > 0 ? parsed : baseSize });
      });
      const sizes = [baseSize, ...runs.map(run => run.size)];
      const max = Math.max(0.01, Math.min(72 / Math.max(...sizes),
        (PAGE_WIDTH - element.x) / Math.max(1, element.width),
        (pageHeight - element.y) / Math.max(1, element.height)));
      const min = Math.min(max, Math.max(10 / Math.min(...sizes), 24 / Math.max(1, element.width)));
      textScale = { editor, baseSize, runs, min, max, last: 1 };
    }
    interactionRef.current = {
      textScale,
      startCrop: element.type === 'image' ? { ...cropOf(element) } : undefined,
      edge,
      id: element.id,
      mode,
      pointerId: event.pointerId,
      pageIndex,
      pageHeight,
      pointerX: event.clientX,
      pointerY: event.clientY,
      startX: element.x,
      startY: element.y,
      startWidth: element.width,
      startHeight: element.height
    };
    setEditingId(null);
    setSelectedId(element.id);
    // El propio control conserva el puntero; los movimientos se procesan en window.
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* navegador sin captura */ }
  };

  const addPage = () => {
    const nextIndex = pages.length;

    setPages(previous => [
      ...previous,
      newPage(paper)
    ]);

    setPageIndex(nextIndex);
    setEditingId(null);
    setSelectedId(null);
    setMobilePagesOpen(false);
    setMobileToolsOpen(false);
  };

  // Eliminar una página con confirmación, sin dejar el cuaderno vacío.
  const deletePage = (index: number) => {
    if (!bookLoaded || pages.length <= 1 || index < 0 || index >= pages.length) return;

    const confirmed = window.confirm(
      `¿Eliminar la página ${index + 1}?\n\nEsta acción eliminará su contenido y no se puede deshacer.`
    );
    if (!confirmed) return;

    // Cerrar cualquier edición o arrastre activo antes de cambiar de hoja.
    interactionRef.current = null;
    setEditingId(null);
    setSelectedId(null);
    setMobilePagesOpen(false);
    setMobileToolsOpen(false);
    setPages(previous => previous.length <= 1 ? previous : previous.filter((_, position) => position !== index));
    setPageIndex(previous => {
      if (index < previous) return previous - 1;
      if (index === previous) return Math.max(0, previous - 1);
      return previous;
    });
  };

  // Crear una copia independiente inmediatamente después de la página elegida.
  const duplicatePage = (index: number) => {
    if (!bookLoaded || index < 0 || index >= pages.length) return;

    const original = pages[index];
    const copy: BookPage = {
      ...original,
      id: crypto.randomUUID(),
      paper: { ...DEFAULT_PAPER, ...original.paper },
      elements: original.elements.map(element => ({
        ...element,
        id: crypto.randomUUID(),
        ...(element.textStyle ? { textStyle: { ...element.textStyle } } : {})
      }))
    };

    interactionRef.current = null;
    setEditingId(null);
    setSelectedId(null);
    setMobilePagesOpen(false);
    setMobileToolsOpen(false);
    setPages(previous => [
      ...previous.slice(0, index + 1),
      copy,
      ...previous.slice(index + 1)
    ]);
    setPageIndex(index + 1);
  };

  // Intercambiar páginas sin modificar su contenido ni sus identificadores.
  const movePage = (index: number, direction: 'up' | 'down') => {
    if (!bookLoaded || index < 0 || index >= pages.length) return;
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= pages.length) return;

    interactionRef.current = null;
    setEditingId(null);
    setSelectedId(null);
    setPages(previous => {
      if (index >= previous.length || target >= previous.length) return previous;
      const reordered = [...previous];
      [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
      return reordered;
    });
    // Mantener visible la misma página, aunque cambie de posición.
    setPageIndex(previous => {
      if (previous === index) return target;
      if (previous === target) return index;
      return previous;
    });
  };

  const changePage = (index: number) => {
    setPageIndex(index);
    setEditingId(null);
    setSelectedId(null);
    setMobilePagesOpen(false);
    setMobileToolsOpen(false);
  };

  const selectedIndex =
    currentPage.elements.findIndex(
      element => element.id === selectedId
    );

  const selectedText = currentPage.elements.find(
    element => element.id === selectedId && element.type === 'text'
  );
  const selectedElement = currentPage.elements[selectedIndex];
  const selectedLocked = isLocked(selectedElement);
  const toggleElementLock = () => {
    if (!selectedElement) return;
    if (selectedElement.type === 'text' && !isLocked(selectedElement)) {
      const plain = new DOMParser().parseFromString(selectedElement.content, 'text/html').body.textContent ?? '';
      if (!plain.replace(/[\u200B-\u200D\uFEFF]/g, '').trim()) return;
    }
    setEditingId(null);
    updatePage(page => ({ ...page, elements: page.elements.map(item => item.id === selectedElement.id
      ? { ...item, locked: !isLocked(item) } : item) }));
  };
  const copyTextBox = () => {
    if (!selectedText) return;
    setCopiedText({ ...selectedText, ...(selectedText.textStyle ? { textStyle: { ...selectedText.textStyle } } : {}) });
  };
  const pasteTextBox = () => {
    if (!copiedText || !bookLoaded) return;
    if (copiedText.width > PAGE_WIDTH || copiedText.height > pageHeight) {
      alert('El cuadro copiado es demasiado grande para esta página.');
      return;
    }
    const copy: LockableElement = { ...copiedText, locked: false, id: crypto.randomUUID(),
      x: Math.max(0, Math.min(PAGE_WIDTH - copiedText.width, copiedText.x + 12)),
      y: Math.max(0, Math.min(pageHeight - copiedText.height, copiedText.y + 12)),
      ...(copiedText.textStyle ? { textStyle: { ...copiedText.textStyle } } : {}) };
    updatePage(page => ({ ...page, elements: [...page.elements, copy] }));
    setEditingId(null);
    setSelectedId(copy.id);
  };
  useEffect(() => {
    if (!bookLoaded) return;
    const root = editorRootRef.current;
    if (!root) return;
    const track = (event: PointerEvent) => { clipboardInsideRef.current = event.target instanceof Node && root.contains(event.target); };
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input,textarea,select,[contenteditable="true"]'))) return;
      if (!clipboardInsideRef.current && !(target instanceof Node && root.contains(target))) return;
      if (target instanceof Node && target !== document.body && !root.contains(target)) return;
      if (editingId || interactionRef.current) return;
      const key = event.key.toLowerCase();
      if (key === 'c' && selectedText) { event.preventDefault(); copyTextBox(); }
      else if (key === 'v' && copiedText) { event.preventDefault(); pasteTextBox(); }
    };
    window.addEventListener('pointerdown', track, true);
    window.addEventListener('keydown', keys, true);
    return () => { window.removeEventListener('pointerdown', track, true); window.removeEventListener('keydown', keys, true); };
  }, [bookLoaded, selectedText, copiedText, editingId, currentPage.id, pageHeight]);
  const activeEditor = selectedText && !selectedLocked ? editors.get(selectedText.id) : undefined;
  const editing = !!selectedText && editingId === selectedText.id;
  // El historial de StarterKit pertenece a cada cuadro de texto.
  useEffect(() => {
    if (!bookLoaded || !activeEditor || activeEditor.isDestroyed) return;
    const root = editorRootRef.current;
    if (!root) return;
    let inside = true;
    const trackPointer = (event: PointerEvent) => {
      inside = event.target instanceof Node && root.contains(event.target);
    };
    const handleHistory = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        if (target.closest('input, textarea, select')) return;
        if (target.isContentEditable && !activeEditor.view.dom.contains(target)) return;
        if (!root.contains(target) && (target !== document.body || !inside)) return;
      } else if (!inside) return;
      if (activeEditor.isDestroyed || interactionRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      if (key === 'y' || event.shiftKey) activeEditor.commands.redo();
      else activeEditor.commands.undo();
    };
    window.addEventListener('pointerdown', trackPointer, true);
    window.addEventListener('keydown', handleHistory, true);
    return () => {
      window.removeEventListener('pointerdown', trackPointer, true);
      window.removeEventListener('keydown', handleHistory, true);
    };
  }, [activeEditor, bookLoaded]);

  type BooleanFormat = 'bold' | 'italic' | 'underline';
  const allMarked = (mark: BooleanFormat) => {
    if (!activeEditor || !selectedText) return false;
    if (editing) return activeEditor.isActive(mark) || !!selectedText.textStyle?.[mark];
    let all = true;
    let found = false;
    activeEditor.state.doc.descendants(node => {
      if (!node.isText) return;
      found = true;
      if (!node.marks.some(m => m.type.name === mark) && !selectedText.textStyle?.[mark]) all = false;
    });
    return found ? all : !!selectedText.textStyle?.[mark];
  };
  const activeBold = allMarked('bold');
  const activeItalic = allMarked('italic');
  const activeUnderline = allMarked('underline');
  const currentFont = (activeEditor?.getAttributes('textStyle').fontFamily || selectedText?.textStyle?.fontFamily) as string | undefined;
  const formatChain = () => {
    if (!activeEditor) return null;
    return editing ? activeEditor.chain().focus() : activeEditor.chain().selectAll();
  };
  const applyFont = (font: string) => {
    if (!activeEditor || !selectedText) return;
    const family = font || 'Arial, sans-serif';
    const style = selectedText.textStyle ?? { variant: 'normal' as const, fontFamily: 'Arial, sans-serif', fontSize: 16, color: '#514750', bold: false };
    // Con selección parcial se cambia solo el fragmento. Sin selección, el estilo
    // queda también guardado como fuente base del cuadro (incluidos cuadros vacíos).
    if (!editing || activeEditor.state.selection.empty) {
      updateElement(selectedText.id, { textStyle: { ...style, fontFamily: family } });
    }
    const chain = formatChain();
    if (font) chain?.setFontFamily(family).run();
    else chain?.unsetFontFamily().run();
  };
  const toggleFormat = (mark: BooleanFormat) => {
    if (!activeEditor || !selectedText) return;
    const enabled = allMarked(mark);
    if (!editing) {
      // Eliminar el estilo heredado para permitir desactivar incluso títulos antiguos.
      const style = selectedText.textStyle;
      if (style) updateElement(selectedText.id, { textStyle: { ...style, [mark]: false } });
      const chain = formatChain();
      if (enabled) chain?.unsetMark(mark).run();
      else chain?.setMark(mark).run();
    } else {
      formatChain()?.toggleMark(mark).run();
    }
  };
  const applyColor = (color: string) => {
    if (!activeEditor || !selectedText || !/^#[0-9a-f]{6}$/i.test(color)) return;
    color = color.toLowerCase();
    if (!formatChain()?.setColor(color).run()) return;
    setColorDraft(color);
    const uid = ownerRef.current;
    if (!uid) return;
    const generation = colorGeneration.current;
    setColorError('');
    colorQueue.current = colorQueue.current.catch(() => undefined).then(async () => {
      const colors = await rememberColor(color, uid);
      if (generation === colorGeneration.current) setRecentColors(colors);
    }).catch(() => {
      if (generation === colorGeneration.current) setColorError('No se pudo guardar el color reciente. Vuelve a aplicarlo.');
    });
  };

  const canMoveBackward = !selectedLocked && selectedIndex > 0;

  const canMoveForward =
    !selectedLocked && selectedIndex >= 0 &&
    selectedIndex <
      currentPage.elements.length - 1;

  return (
    <section className="kuro-editor" ref={editorRootRef}>
      <style>{`
        .kuro-editor .kuro-thumbnail[data-kuro-drop-hover="true"] {
          outline: 2px solid #d879a9;
          outline-offset: 3px;
          background: #fde7f1;
          box-shadow: 0 0 0 5px #f7d6e7;
        }
      `}</style>
      <div className="kuro-editor-top">
        <div className="kuro-editor-heading">
          <BookOpen size={22} />

          <div>
            <h3>Mi mini libro</h3>
            <p>Tu espacio para crear</p>
          </div>
        </div>

        <span className="kuro-editor-status">
          {saveStatus === 'loading' &&
            'Cargando...'}

          {saveStatus === 'saving' &&
            'Guardando...'}

          {saveStatus === 'saved' &&
            '✓ Guardado en la nube'}

          {saveStatus === 'error' &&
            'Error de guardado'}
        </span>
      </div>

      {saveError && (
        <div role="alert" className="kuro-editor-status">
          {saveError} {bookLoaded && <button type="button" onClick={() => setRetry(value => value + 1)}>Reintentar guardado</button>}
        </div>
      )}

      {/* Barra exclusiva para celular. La barra de escritorio se conserva. */}
      <div className="kuro-mobile-tools" aria-label="Herramientas del mini libro">
        <div className="kuro-mobile-tools-main">
          <button type="button" onClick={() => { addText('normal'); setMobileToolsOpen(false); }} disabled={!bookLoaded}>
            <Type size={19} /><span>Texto</span>
          </button>
          <label className="kuro-mobile-image-button">
            <ImagePlus size={19} /><span>Imagen</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { void addImage(event); setMobileToolsOpen(false); }} disabled={!bookLoaded || imageUploadBusy} hidden />
          </label>
          <button type="button" className={paperPanelOpen ? 'is-active' : ''}
            onClick={() => { setPaperPanelOpen(previous => !previous); setMobileToolsOpen(false); }}
            disabled={!bookLoaded} aria-expanded={paperPanelOpen}>
            <FileText size={19} /><span>Papel</span>
          </button>
          {bookLoaded && selectedElement && (
            <button type="button" className={selectedLocked ? 'is-active' : ''}
              onClick={toggleElementLock} aria-pressed={selectedLocked}>
              {selectedLocked ? <Unlock size={19} /> : <Lock size={19} />}
              <span>{selectedLocked ? 'Desfijar' : 'Fijar'}</span>
            </button>
          )}
          <button type="button" className={mobileToolsOpen ? 'is-active' : ''}
            onClick={() => setMobileToolsOpen(previous => !previous)}
            disabled={!bookLoaded} aria-expanded={mobileToolsOpen} aria-controls="kuro-mobile-more-menu">
            <MoreHorizontal size={19} /><span>Más</span>
          </button>
        </div>
        {mobileToolsOpen && (
          <div id="kuro-mobile-more-menu" className="kuro-mobile-tools-more" aria-label="Más herramientas">
            <button type="button" onClick={() => { addText('title'); setMobileToolsOpen(false); }}>Título</button>
            <button type="button" onClick={() => { addText('subtitle'); setMobileToolsOpen(false); }}>Subtítulo</button>
            <button type="button" onClick={() => { moveLayer('forward'); setMobileToolsOpen(false); }} disabled={!canMoveForward}>
              <ArrowUp size={17} /> Adelante
            </button>
            <button type="button" onClick={() => { moveLayer('backward'); setMobileToolsOpen(false); }} disabled={!canMoveBackward}>
              <ArrowDown size={17} /> Atrás
            </button>
            <button type="button" className="kuro-mobile-danger" onClick={() => { deleteSelected(); setMobileToolsOpen(false); }} disabled={!selectedId || selectedLocked}>
              <Trash2 size={17} /> Eliminar
            </button>
          </div>
        )}
      </div>

      <div className="kuro-editor-toolbar">
        <div className="kuro-tool-group">
          <button
            type="button"
            onClick={() => addText('normal')}
            disabled={!bookLoaded}
            title="Agregar texto"
          >
            <Type size={19} />
            <span>Texto</span>
          </button>

          <label
            className="kuro-tool-button"
            title="Agregar imagen"
          >
            <ImagePlus size={19} />
            <span>Imagen</span>

            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={addImage}
              disabled={!bookLoaded || imageUploadBusy}
              hidden
            />
          </label>

          <button
            type="button"
            onClick={() =>
              setPaperPanelOpen(previous => !previous)
            }
            disabled={!bookLoaded}
            className={
              paperPanelOpen
                ? 'kuro-tool-active'
                : ''
            }
            aria-expanded={paperPanelOpen}
          >
            <FileText size={19} />
            <span>Papel</span>
          </button>
        </div>

        <div className="kuro-tool-group">
          <button type="button" onClick={() => addText('title')} disabled={!bookLoaded} title="Agregar título">Título</button>
          <button type="button" onClick={() => addText('subtitle')} disabled={!bookLoaded} title="Agregar subtítulo">Subtítulo</button>
        </div>

        <div className="kuro-tool-divider" />

        <div className="kuro-tool-group">
          <button
            type="button"
            onClick={() => moveLayer('forward')}
            disabled={!bookLoaded || !canMoveForward}
          >
            <ArrowUp size={19} />
            <span>Adelante</span>
          </button>

          <button
            type="button"
            onClick={() => moveLayer('backward')}
            disabled={!bookLoaded || !canMoveBackward}
          >
            <ArrowDown size={19} />
            <span>Atrás</span>
          </button>
        </div>

        <div className="kuro-tool-divider" />

        {bookLoaded && selectedElement && (
          <button type="button" className={selectedLocked ? 'kuro-tool-active' : ''}
            onClick={toggleElementLock} aria-pressed={selectedLocked}
            title={selectedLocked ? 'Desfijar elemento' : 'Fijar elemento'}>
            {selectedLocked ? <Unlock size={19} /> : <Lock size={19} />}
            <span>{selectedLocked ? 'Desfijar' : 'Fijar'}</span>
          </button>
        )}

        <button
          type="button"
          className="kuro-delete-button"
          onClick={deleteSelected}
          disabled={!bookLoaded || !selectedId || selectedLocked}
        >
          <Trash2 size={19} />
          <span>Eliminar</span>
        </button>
      </div>

      {selectedText && !selectedLocked && (
        <div className="kuro-top-text-format" role="toolbar" aria-label="Formato de texto">
          <span className="kuro-format-caption">Formato de texto</span>
          <div className="kuro-format-actions">
            <button type="button" title="Deshacer texto (Ctrl + Z)" aria-label="Deshacer texto"
              disabled={!activeEditor || !activeEditor.can().undo()}
              onMouseDown={event => event.preventDefault()}
              onClick={() => activeEditor?.commands.undo()}>↶</button>
            <button type="button" title="Rehacer texto (Ctrl + Y)" aria-label="Rehacer texto"
              disabled={!activeEditor || !activeEditor.can().redo()}
              onMouseDown={event => event.preventDefault()}
              onClick={() => activeEditor?.commands.redo()}>↷</button>
          </div>
          <label className="kuro-format-font">
            <span>Fuente</span>
            <select
              value={currentFont ?? ''}
              disabled={!activeEditor}
              onChange={event => {
                if (!activeEditor) return;
                applyFont(event.target.value);
              }}
            >
              <option value="">Fuente original</option>
              <option value="Arial, sans-serif">Arial</option>
              <option value="Georgia, serif">Georgia</option>
              <option value="'Trebuchet MS', sans-serif">Trebuchet</option>
              <option value="'Comic Sans MS', cursive">Comic Sans</option>
              <option value="'Courier New', monospace">Courier New</option>
              <option value="'Poppins', sans-serif">Poppins</option>
            </select>
          </label>
          <label className="kuro-format-font">
            <span>Tamaño</span>
            <select aria-label="Tamaño de letra" disabled={!activeEditor}
              value={activeEditor?.getAttributes('textStyle').fontSize ?? ''}
              onChange={event => {
                if (!activeEditor) return;
                formatChain()?.setMark('textStyle', {
                  fontSize: event.target.value || null
                }).run();
              }}>
              <option value="">Original ({selectedText.textStyle?.fontSize ?? 16} px)</option>
              {Array.from({ length: 63 }, (_, index) => index + 10).map(size => (
                <option key={size} value={`${size}px`}>{size} px</option>
              ))}
            </select>
          </label>
          <div className="kuro-format-actions">
            <button type="button" title="Negrita" aria-label="Negrita"
              aria-pressed={activeBold} className={activeBold ? 'is-active' : ''}
              disabled={!activeEditor}
              onMouseDown={event => event.preventDefault()}
              onClick={() => toggleFormat('bold')}>
              <strong>B</strong>
            </button>
            <button type="button" title="Cursiva" aria-label="Cursiva"
              aria-pressed={activeItalic} className={activeItalic ? 'is-active' : ''}
              disabled={!activeEditor}
              onMouseDown={event => event.preventDefault()}
              onClick={() => toggleFormat('italic')}>
              <em>I</em>
            </button>
            <button type="button" title="Subrayado" aria-label="Subrayado"
              aria-pressed={activeUnderline} className={activeUnderline ? 'is-active' : ''}
              disabled={!activeEditor}
              onMouseDown={event => event.preventDefault()}
              onClick={() => toggleFormat('underline')}>
              <u>U</u>
            </button>
          </div>
          <label className="kuro-format-color">
            <span>Color</span>
            <input type="color" value={colorDraft} disabled={!activeEditor}
              onChange={event => setColorDraft(event.target.value)} />
            <button type="button" disabled={!activeEditor} onMouseDown={event => event.preventDefault()}
              onClick={() => applyColor(colorDraft)} style={{ cursor: 'pointer' }}>Aplicar</button>
          </label>
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, flexBasis: '100%' }}>
            <span>Colores recientes:</span>
            {!recentColors.length && <span className="kuro-format-help">Aún no hay colores guardados</span>}
            {recentColors.map(color => <button key={color} type="button" title={color} aria-label={`Aplicar color ${color}`}
              disabled={!activeEditor} onMouseDown={event => event.preventDefault()} onClick={() => applyColor(color)}
              style={{ background: color, width: 27, height: 27, borderRadius: '50%', border: '1px solid #d9b6ca', cursor: 'pointer', padding: 0 }} />)}
            {colorError && <span role="alert">{colorError}</span>}
          </div>
        </div>
      )}

      {paperPanelOpen && (
        <div className="kuro-paper-panel">
          <div className="kuro-paper-panel-heading">
            <div>
              <h4>Personalizar papel</h4>
              <p>
                Configura la página actual.
              </p>
            </div>

            <button
              type="button"
              onClick={() =>
                setPaperPanelOpen(false)
              }
              aria-label="Cerrar selector"
            >
              <X size={19} />
            </button>
          </div>

          <h5>Tipo de hoja</h5>

          <div className="kuro-paper-options">
            {PAPER_TYPES.map(option => (
              <button
                type="button"
                key={option.value}
                className={
                  'kuro-paper-option' +
                  (paper.type === option.value
                    ? ' active'
                    : '')
                }
                onClick={() =>
                  updatePaper({
                    type: option.value
                  })
                }
              >
                <span
                  className={
                    'kuro-paper-preview ' +
                    'paper-' + option.value
                  }
                />

                <span>{option.label}</span>

                {paper.type === option.value && (
                  <Check size={15} />
                )}
              </button>
            ))}
          </div>

          <div className="kuro-paper-settings-grid">
            <div>
              <h5>Color del papel</h5>

              <div className="kuro-paper-colors">
                {PAPER_COLORS.map(option => (
                  <button
                    type="button"
                    key={option.value}
                    className={
                      'kuro-color-choice' +
                      (paper.color === option.value
                        ? ' active'
                        : '')
                    }
                    title={option.label}
                    aria-label={
                      'Color ' + option.label
                    }
                    aria-pressed={
                      paper.color === option.value
                    }
                    style={{
                      backgroundColor: option.hex
                    }}
                    onClick={() =>
                      updatePaper({
                        color: option.value
                      })
                    }
                  >
                    {paper.color === option.value && (
                      <Check size={16} />
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <h5>Tamaño de hoja</h5>

              <select
                className="kuro-paper-select"
                value={paper.size}
                onChange={event =>
                  updatePaper({
                    size: event.target
                      .value as PaperSize
                  })
                }
              >
                {PAPER_SIZES.map(option => (
                  <option
                    key={option.value}
                    value={option.value}
                  >
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            className="kuro-apply-all"
            onClick={applyPaperToAll}
          >
            Aplicar este papel a todas las páginas
          </button>
        </div>
      )}

      {bookLoaded && (
        <div className="kuro-mobile-navigation" aria-label="Navegación del cuaderno">
          <button type="button" className={mobilePagesOpen ? 'is-active' : ''}
            onClick={() => setMobilePagesOpen(open => !open)}
            aria-expanded={mobilePagesOpen} aria-controls="kuro-pages-panel">
            <PanelsTopLeft size={18} /> Páginas
          </button>
          <div className="kuro-mobile-navigation-steps">
            <button type="button" onClick={() => changePage(pageIndex - 1)}
              disabled={pageIndex === 0} aria-label="Página anterior"><ChevronLeft size={19}/></button>
            <span>Página {pageIndex + 1} / {pages.length}</span>
            <button type="button" onClick={() => changePage(pageIndex + 1)}
              disabled={pageIndex >= pages.length - 1} aria-label="Página siguiente"><ChevronRight size={19}/></button>
          </div>
          <button type="button" onClick={addPage} aria-label="Agregar página"><Plus size={19}/></button>
        </div>
      )}

      <div className={'kuro-editor-layout' + (mobilePagesOpen ? ' kuro-pages-open' : '')}>
        {bookLoaded && (
          <div id="kuro-pages-panel" className="kuro-mobile-pages-container">
          <PageThumbnails
            pages={thumbnailPages}
            activeIndex={pageIndex}
            onSelect={changePage}
            onAdd={addPage}
            onDelete={deletePage}
            onDuplicate={duplicatePage}
            onMove={movePage}
          />
          </div>
        )}

      <div
        className="kuro-editor-workspace"
        style={{
          pointerEvents: bookLoaded
            ? 'auto'
            : 'none',
          opacity: bookLoaded ? 1 : 0.5
        }}
      >
        <div className="kuro-page-surround">
          <div className="kuro-canvas-zoom" aria-label="Zoom de la hoja">
            <button type="button" aria-label="Alejar" onClick={() => setZoom(value => Math.max(.25, value - .25))} disabled={zoom <= .25}>−</button>
            <button type="button" onClick={() => setZoom(1)} title="Ajustar al ancho">{Math.round(zoom * 100)}%</button>
            <button type="button" aria-label="Acercar" onClick={() => setZoom(value => Math.min(3, value + .25))} disabled={zoom >= 3}>＋</button>
          </div>
          <div className="kuro-canvas-viewport" ref={canvasViewportRef}>
          <div className="kuro-canvas-size" style={{ width: visualPageWidth, height: REFERENCE_WIDTH * pageHeight / PAGE_WIDTH * visualScale, left: horizontalOffset }}>
          <div
            ref={pageRef}
            className="kuro-paper"
            style={{ ...getPaperStyle(paper), position: 'absolute', top: 0, left: 0, width: REFERENCE_WIDTH, height: REFERENCE_WIDTH * pageHeight / PAGE_WIDTH, maxWidth: 'none', transform: `scale(${visualScale})`, transformOrigin: 'top left' }}
            onPointerDown={event => {
              if (
                event.target === event.currentTarget
              ) {
                setEditingId(null);
    setSelectedId(null);
              }
            }}
          >
            {currentPage.elements.map(
              (element, index) => (
                <div
                  key={element.id}
                  data-kuro-text-frame={element.type === 'text' ? element.id : undefined}
                  className={
                    'kuro-element' +
                    (selectedId === element.id
                      ? ' is-selected'
                      : '')
                  }
                  style={{
                    left: `${
                      element.x / PAGE_WIDTH * 100
                    }%`,
                    top: `${
                      element.y / pageHeight * 100
                    }%`,
                    width: `${
                      element.width / PAGE_WIDTH * 100
                    }%`,
                    height: `${
                      element.height / pageHeight * 100
                    }%`,
                    zIndex: index + 1,
                    minHeight: 0,
                    minWidth: 0,
                    ...(editingId !== element.id ? { touchAction: 'none', cursor: isLocked(element) ? 'default' : 'grab', userSelect: 'none' } : {}),
                    ...(element.type === 'image' ? { minWidth: 0 } : {})
                  }}
                  onPointerDown={event => {
                    if (!bookLoaded) return;
                    if (editingId === element.id && element.type === 'text') {
                      event.stopPropagation();
                      return;
                    }
                    startInteraction(event, element, 'move');
                  }}
                  onDoubleClick={event => {
                    if (element.type !== 'text' || isLocked(element)) return;
                    event.stopPropagation();
                    setSelectedId(element.id);
                    setEditingId(element.id);
                  }}
                  onPointerUp={event => {
                    if (event.pointerType !== 'touch' || element.type !== 'text' || isLocked(element) || editingId === element.id) return;
                    const previous = lastTap.current;
                    const now = Date.now();
                    if (previous?.id === element.id && now - previous.time < 350 && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < 20) {
                      lastTap.current = null;
                      setSelectedId(element.id);
                      setEditingId(element.id);
                    } else {
                      lastTap.current = { id: element.id, time: now, x: event.clientX, y: event.clientY };
                    }
                  }}
                >
                  {element.type === 'text' ? (
                    <AutoGrowTextBox
                      element={element}
                      pageHeight={pageHeight}
                      pageRef={pageRef}
                      onChange={html => updateElement(element.id, { content: html })}
                      onSizeChange={(width, height) => updateElement(element.id, { width, height })}
                      onSelect={() => setSelectedId(element.id)}
                      editable={!isLocked(element) && editingId === element.id}
                      onEditorReady={registerEditor}
                      onEditorStateChange={refreshToolbar}
                    />
                  ) : (
                    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', pointerEvents: 'none' }}>
                      <img
                        src={imageSource(element.content)}
                        alt="Imagen del mini libro"
                        style={element.crop ? {
                          position: 'absolute', display: 'block', maxWidth: 'none', maxHeight: 'none',
                          width: `${100 / cropOf(element).width}%`, height: `${100 / cropOf(element).height}%`,
                          left: `${-100 * cropOf(element).x / cropOf(element).width}%`,
                          top: `${-100 * cropOf(element).y / cropOf(element).height}%`,
                          objectFit: 'fill', pointerEvents: 'none', userSelect: 'none'
                        } : { width: '100%', height: '100%', objectFit: 'contain', display: 'block', pointerEvents: 'none' }}
                        draggable={false}
                      />
                    </div>
                  )}

                  {isLocked(element) && selectedId === element.id && <span title={element.type === 'text' ? 'Texto fijado' : 'Imagen fijada'} style={{ position: 'absolute', top: 2, right: 2, pointerEvents: 'none', background: '#fff3f8', color: '#92536f', borderRadius: 5, padding: 3 }}><Lock size={15}/></span>}
                  {selectedId === element.id && !isLocked(element) && (
                    <>
                      {(['left', 'right', 'top', 'bottom'] as const).map(edge => {
                        const horizontal = edge === 'top' || edge === 'bottom';
                        const labels = { left: 'izquierda', right: 'derecha', top: 'arriba', bottom: 'abajo' };
                        return <div key={edge} role="button" aria-label={element.type === 'image' ? `Recortar imagen hacia ${labels[edge]}` : `Ajustar marco hacia ${labels[edge]}`}
                          title={element.type === 'image' ? 'Recortar o recuperar borde de imagen' : `Ajustar marco hacia ${labels[edge]} sin cambiar la letra`}
                          style={{ position: 'absolute', zIndex: 31, touchAction: 'none', userSelect: 'none',
                            pointerEvents: 'auto', background: '#fff', border: '1px solid #d987b0', borderRadius: 8,
                            boxSizing: 'border-box', width: horizontal ? 24 : 10, height: horizontal ? 10 : 24,
                            left: edge === 'left' ? 0 : edge === 'right' ? '100%' : '50%',
                            top: edge === 'top' ? 0 : edge === 'bottom' ? '100%' : '50%',
                            transform: 'translate(-50%, -50%)', cursor: horizontal ? 'ns-resize' : 'ew-resize' }}
                          onPointerDown={event => startInteraction(event, element, element.type === 'image' ? 'crop' : 'frame', edge)}
                          onClick={event => { event.preventDefault(); event.stopPropagation(); }} />;
                      })}
                        <div
                          className="kuro-resize-handle kuro-touch-resize-handle"
                          role="button"
                          tabIndex={0}
                          aria-label="Arrastrar para cambiar el tamaño"
                          title="Cambiar tamaño"
                          style={{ touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', pointerEvents: 'auto', zIndex: 30 }}
                          onPointerDown={event => startInteraction(event, element, 'resize')}
                          onClick={event => { event.preventDefault(); event.stopPropagation(); }}
                        />
                    </>
                  )}
                </div>
              )
            )}
          </div>

          </div>
          </div>
          <div className="kuro-horizontal-position-bar">
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={horizontalPosition}
              aria-label="Posición horizontal de la hoja"
              aria-valuetext={horizontalPosition === 50 ? 'Centro' : horizontalPosition < 50 ? `Izquierda ${50 - horizontalPosition}` : `Derecha ${horizontalPosition - 50}`}
              onChange={event => setHorizontalPosition(Number(event.currentTarget.value))}
            />
          </div>
          <div className="kuro-page-label">
            Página {pageIndex + 1}
            {' · '}
            {PAPER_TYPES.find(
              item => item.value === paper.type
            )?.label}
            {' · '}
            {paper.size.toUpperCase()}
          </div>
        </div>
      </div>

      </div>

      <div className="kuro-editor-footer">
        <div className="kuro-page-navigation">
          <button
            type="button"
            disabled={
              !bookLoaded || pageIndex === 0
            }
            onClick={() =>
              changePage(pageIndex - 1)
            }
            aria-label="Página anterior"
          >
            <ChevronLeft size={20} />
          </button>

          <span>
            {pageIndex + 1} / {pages.length}
          </span>

          <button
            type="button"
            disabled={
              !bookLoaded ||
              pageIndex === pages.length - 1
            }
            onClick={() =>
              changePage(pageIndex + 1)
            }
            aria-label="Página siguiente"
          >
            <ChevronRight size={20} />
          </button>
        </div>

        <button
          type="button"
          className="kuro-new-page"
          onClick={addPage}
          disabled={!bookLoaded}
        >
          <Plus size={18} />
          Nueva página
        </button>
      </div>
    </section>
  );
}
