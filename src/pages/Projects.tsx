import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, ClipboardList, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import {
  deleteCloudProject, getCloudProjects, saveCloudProject,
  type CrochetProject, type ProjectStatus
} from '../services/projectService';
import { getCloudBookChoices, requireAccount, type BookChoice } from '../services/cloudBookChoices';
import '../styles/projects.css';
import BulletTextarea from '../components/editor/BulletTextarea';

type ProjectDraft = Pick<CrochetProject,
  'name' | 'description' | 'status' | 'progress' | 'materials' | 'notes' | 'bookId' | 'referenceImage'> & { price: number };

const INITIAL_DRAFT: ProjectDraft = {
  name: '', description: '', status: 'pendiente', progress: 0, materials: '', notes: '', bookId: null, price: 0, referenceImage: null
};
const formatMoney = (value: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(value);
const STATUS: Record<ProjectStatus, string> = {
  pendiente: 'Pendiente', en_proceso: 'En proceso', pausado: 'Pausado', terminado: 'Terminado'
};

type ProjectsProps = {
  onOpenBook?: (bookId: string) => void;
  requestedProjectId?: string | null;
};

// Reducir la imagen antes de enviarla a Supabase.
async function makeReferenceImage(file: File): Promise<string> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    throw new Error('Selecciona una imagen JPG, PNG o WebP de hasta 10 MB.');
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('No se pudo abrir la imagen.'));
      image.src = url;
    });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('Imagen inválida.');
    const scale = Math.min(1, 400 / image.naturalWidth, 400 / image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No se pudo preparar la miniatura.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.7, 0.5, 0.3]) {
      const result = canvas.toDataURL('image/jpeg', quality);
      if (result.startsWith('data:image/jpeg;base64,') && result.length <= 180000) return result;
    }
    throw new Error('No se pudo reducir la imagen. Prueba con otra.');
  } finally { URL.revokeObjectURL(url); }
}

export default function Projects({ onOpenBook, requestedProjectId = null }: ProjectsProps) {
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [projects, setProjects] = useState<CrochetProject[]>([]);
  const [miniBooks, setMiniBooks] = useState<BookChoice[]>([]);
  const [booksLoading, setBooksLoading] = useState(true);
  const [booksError, setBooksError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ProjectStatus | 'todos'>('todos');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<ProjectDraft>({ ...INITIAL_DRAFT });
  const [saving, setSaving] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState('');
  const imageGeneration = useRef(0);
  useEffect(() => () => { imageGeneration.current++; }, []);

  async function selectReference(file?: File) {
    if (!file) return;
    const generation = ++imageGeneration.current;
    setImageBusy(true);
    setImageError('');
    try {
      const referenceImage = await makeReferenceImage(file);
      if (generation === imageGeneration.current) setDraft(d => ({ ...d, referenceImage }));
    } catch (err) {
      if (generation === imageGeneration.current) setImageError(err instanceof Error ? err.message : 'No se pudo cargar la imagen.');
    } finally {
      if (generation === imageGeneration.current) setImageBusy(false);
    }
  }

  function resetImagePicker() {
    imageGeneration.current++;
    setImageBusy(false);
    setImageError('');
  }
  const requestedCardRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let active = true;
    requireAccount().then(async owner => {
      const items = await getCloudProjects(owner);
      if (active) { setOwnerId(owner); setProjects(items); }
    })
      .catch(() => { if (active) setError('No pudimos cargar tus proyectos. Comprueba tu conexión y vuelve a abrir esta sección.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    requireAccount().then(getCloudBookChoices)
      .then(books => { if (active) setMiniBooks(books); })
      .catch(error => { console.error(error); if (active) setBooksError('No pudimos cargar los mini libros de Supabase.'); })
      .finally(() => { if (active) setBooksLoading(false); });
    return () => { active = false; };
  }, []);

  // Al llegar desde Mis pedidos, mostrar el proyecto aunque antes hubiera filtros.
  useEffect(() => {
    if (!requestedProjectId) return;
    setSearch('');
    setFilter('todos');
  }, [requestedProjectId]);

  // Desplazarse a la tarjeta solicitada cuando termine de cargar.
  useEffect(() => {
    if (!requestedProjectId || loading || !projects.some(p => p.id === requestedProjectId)) return;
    const frame = requestAnimationFrame(() => {
      requestedCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      requestedCardRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [requestedProjectId, loading, projects]);

  const bookTitles = useMemo(() => new Map(miniBooks.map(book => [book.id, book.title])), [miniBooks]);

  const filteredProjects = useMemo(() => projects.filter(project =>
    (filter === 'todos' || project.status === filter) &&
    [project.name, project.description, project.materials, bookTitles.get(project.bookId ?? '') ?? ''].some(value =>
      value.toLocaleLowerCase().includes(search.toLocaleLowerCase().trim())
    )
  ), [projects, filter, search, bookTitles]);

  const counts = {
    total: projects.length,
    active: projects.filter(item => item.status === 'en_proceso').length,
    finished: projects.filter(item => item.status === 'terminado').length
  };

  function openNew() {
    resetImagePicker();
    setDraft({ ...INITIAL_DRAFT });
    setEditingId(null);
    setError('');
    setFormOpen(true);
  }

  function openEdit(project: CrochetProject) {
    resetImagePicker();
    const { name, description, status, progress, materials, notes, bookId } = project;
    setDraft({ name, description, status, progress, materials, notes, bookId: bookId ?? null, price: project.price ?? 0, referenceImage: project.referenceImage ?? null });
    setEditingId(project.id);
    setError('');
    setFormOpen(true);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (imageBusy) return;
    if (!ownerId || !draft.name.trim() || saving) return;
    if (!Number.isSafeInteger(draft.price) || draft.price < 0) {
      setError('Ingresa un precio válido en pesos chilenos.');
      return;
    }
    setSaving(true);
    setError('');
    const previous = editingId ? projects.find(p => p.id === editingId) : undefined;
    const now = new Date().toISOString();
    const item: CrochetProject = {
      ...draft,
      name: draft.name.trim(),
      progress: draft.status === 'terminado' ? 100 : Math.max(0, Math.min(100, draft.progress)),
      id: previous?.id ?? crypto.randomUUID(),
      createdAt: previous?.createdAt ?? now,
      updatedAt: previous?.updatedAt ?? now
    };
    try {
      const saved = await saveCloudProject(item, ownerId, !!editingId);
      setProjects(items => [saved, ...items.filter(p => p.id !== saved.id)]);
      setFormOpen(false);
      setEditingId(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'No se pudo guardar el proyecto. Inténtalo nuevamente.');
    } finally {
      setSaving(false);
    }
  }

  async function remove(project: CrochetProject) {
    if (!ownerId) return;
    if (!window.confirm(`¿Eliminar el proyecto «${project.name}»? Esta acción no se puede deshacer.`)) return;
    setError('');
    try {
      await deleteCloudProject(project.id, ownerId);
      setProjects(items => items.filter(item => item.id !== project.id));
    } catch {
      setError('No se pudo eliminar el proyecto.');
    }
  }

  return (
    <section className="kuro-projects" aria-label="Mis proyectos">
      <header className="kuro-projects-heading">
        <div>
          <span className="kuro-projects-eyebrow">Mi rincón creativo ♡</span>
          <h2>🧶 Mis proyectos</h2>
          <p>Organiza tus tejidos y acompaña cada avance.</p>
        </div>
        <button type="button" className="kuro-projects-primary" onClick={openNew} disabled={!ownerId}>
          <Plus size={18} /> Nuevo proyecto
        </button>
      </header>

      <div className="kuro-projects-summary" aria-label="Resumen de proyectos">
        <div><strong>{counts.total}</strong><span>Mis proyectos</span></div>
        <div><strong>{counts.active}</strong><span>En proceso</span></div>
        <div><strong>{counts.finished}</strong><span>Terminados</span></div>
      </div>

      <div className="kuro-projects-controls">
        <label className="kuro-projects-search">
          <Search size={18} aria-hidden="true" />
          <span className="kuro-projects-sr-only">Buscar proyectos</span>
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar proyectos..." />
        </label>
        <label className="kuro-projects-filter">
          <span className="kuro-projects-sr-only">Filtrar por estado</span>
          <select value={filter} onChange={event => setFilter(event.target.value as ProjectStatus | 'todos')}>
            <option value="todos">Todos los estados</option>
            {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>

      {error && <p className="kuro-projects-error" role="alert">{error}</p>}
      {!loading && requestedProjectId && !projects.some(p => p.id === requestedProjectId) && (
        <p className="kuro-projects-error" role="status">El proyecto asociado al pedido ya no está disponible.</p>
      )}

      {loading ? <p className="kuro-projects-empty">Cargando proyectos...</p> : filteredProjects.length === 0 ? (
        <div className="kuro-projects-empty">
          <ClipboardList size={38} strokeWidth={1.4} />
          <h3>{projects.length ? 'No encontramos proyectos' : 'Aquí comenzarán tus tejidos ♡'}</h3>
          <p>{projects.length ? 'Prueba otra búsqueda o filtro.' : 'Crea tu primer proyecto para llevar su progreso y tus notas.'}</p>
          {projects.length === 0 && <button type="button" className="kuro-projects-primary" onClick={openNew} disabled={!ownerId}><Plus size={17} /> Crear proyecto</button>}
        </div>
      ) : (
        <div className="kuro-projects-grid">
          {filteredProjects.map(project => (
            <article
              className="kuro-projects-card"
              key={project.id}
              ref={project.id === requestedProjectId ? requestedCardRef : undefined}
              tabIndex={project.id === requestedProjectId ? -1 : undefined}
              style={project.id === requestedProjectId ? {
                outline: '3px solid #da8fb5',
                outlineOffset: '3px',
                scrollMargin: '24px'
              } : undefined}
            >
              <div className="kuro-projects-cardtop">
                <span className={`kuro-projects-status is-${project.status}`}>{STATUS[project.status]}</span>
                <span className="kuro-projects-heart" aria-hidden="true">♡</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                {project.referenceImage && <img src={project.referenceImage} alt="Imagen de referencia" loading="lazy" style={{ width: 90, height: 90, maxWidth: '35%', objectFit: 'contain', borderRadius: 12, background: '#fff5fa', border: '1px solid #edcede', flexShrink: 0 }} />}
                <h3>{project.name}</h3>
              </div>
              <p className="kuro-projects-details"><strong>Precio:</strong> {formatMoney(project.price ?? 0)}</p>
              {project.description && <p className="kuro-projects-description">{project.description}</p>}
              {project.bookId && (
                <p className="kuro-projects-details">
                  <strong>Mini libro asociado:</strong>{' '}
                  {bookTitles.get(project.bookId) ?? 'No disponible en la biblioteca'}
                </p>
              )}
              <div className="kuro-projects-progress-heading"><span>Progreso</span><strong>{project.progress}%</strong></div>
              <div className="kuro-projects-progressbar" role="progressbar" aria-label={`Progreso de ${project.name}`} aria-valuenow={project.progress} aria-valuemin={0} aria-valuemax={100}>
                <span style={{ width: `${project.progress}%` }} />
              </div>
              {project.materials && <p className="kuro-projects-details"><strong>Materiales:</strong> <span style={{ whiteSpace: 'pre-wrap' }}>{project.materials}</span></p>}
              {project.notes && <p className="kuro-projects-details"><strong>Notas:</strong> {project.notes}</p>}
              <div className="kuro-projects-actions">
                {project.bookId && bookTitles.has(project.bookId) && onOpenBook && (
                  <button type="button" onClick={() => onOpenBook(project.bookId!)}>
                    <BookOpen size={16} /> Abrir patrón
                  </button>
                )}
                <button type="button" onClick={() => openEdit(project)}><Pencil size={16} /> Editar</button>
                <button type="button" className="is-danger" onClick={() => void remove(project)}><Trash2 size={16} /> Eliminar</button>
              </div>
            </article>
          ))}
        </div>
      )}

      {formOpen && (
        <div className="kuro-projects-overlay" onMouseDown={event => { if (event.target === event.currentTarget && !saving) setFormOpen(false); }}>
          <div className="kuro-projects-dialog" role="dialog" aria-modal="true" aria-labelledby="project-form-title">
            <div className="kuro-projects-dialogtop">
              <h3 id="project-form-title">{editingId ? 'Editar proyecto ♡' : 'Nuevo proyecto ♡'}</h3>
              <button type="button" aria-label="Cerrar" onClick={() => setFormOpen(false)} disabled={saving}><X size={20}/></button>
            </div>
            <form onSubmit={event => void submit(event)}>
              <div style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
                <label>Imagen de referencia (opcional)
                  <input type="file" accept="image/jpeg,image/png,image/webp" disabled={saving || imageBusy}
                    onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void selectReference(file); }} />
                </label>
                {draft.referenceImage && <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <img src={draft.referenceImage} alt="Vista previa" style={{ width: 90, height: 90, objectFit: 'contain', borderRadius: 12, border: '1px solid #edcede' }} />
                  <button type="button" disabled={saving || imageBusy} className="kuro-projects-secondary" onClick={() => { resetImagePicker(); setDraft(d => ({ ...d, referenceImage: null })); }}>Quitar imagen</button>
                </div>}
                {imageBusy && <small role="status">Preparando imagen...</small>}
                {imageError && <small role="alert">{imageError}</small>}
              </div>
              <label>Nombre del proyecto *
                <input required maxLength={100} value={draft.name} onChange={e => setDraft(d => ({...d, name: e.target.value}))} placeholder="Ej. Conejito de crochet" autoFocus />
              </label>
              <label>Precio del proyecto (CLP)
                <input type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1} value={draft.price} onChange={e => setDraft(d => ({ ...d, price: Number(e.target.value) }))} />
              </label>
              <label>Descripción
                <textarea rows={2} value={draft.description} onChange={e => setDraft(d => ({...d, description: e.target.value}))} placeholder="¿Qué vas a tejer?" />
              </label>
              <label>Mini libro de mi biblioteca (opcional)
                <select disabled={booksLoading || !!booksError} value={draft.bookId ?? ''} onChange={e => setDraft(d => ({ ...d, bookId: e.target.value || null }))}>
                  <option value="">Sin mini libro asociado</option>
                  {draft.bookId && !bookTitles.has(draft.bookId) && (
                    <option value={draft.bookId}>Mini libro no disponible (mantener asociación)</option>
                  )}
                  {booksLoading ? (
                    <option disabled value="__loading">Cargando biblioteca...</option>
                  ) : booksError ? (
                    <option disabled value="__error">Biblioteca no disponible</option>
                  ) : miniBooks.length === 0 ? (
                    <option disabled value="__empty">No hay mini libros existentes</option>
                  ) : miniBooks.map(book => (
                    <option value={book.id} key={book.id}>{book.title}</option>
                  ))}
                </select>
              </label>
              {miniBooks.length === 0 && !booksError && !booksLoading && (
                <p className="kuro-projects-details" role="status">No hay mini libros existentes</p>
              )}
              {booksError && <p className="kuro-projects-error" role="alert">{booksError}</p>}
              <div className="kuro-projects-formrow">
                <label>Estado
                  <select value={draft.status} onChange={e => {
                    const status = e.target.value as ProjectStatus;
                    setDraft(d => ({...d, status, progress: status === 'terminado' ? 100 : d.progress}));
                  }}>
                    {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label>Avance: {draft.status === 'terminado' ? 100 : draft.progress}%
                  <input type="range" min={0} max={100} step={5} disabled={draft.status === 'terminado'} value={draft.status === 'terminado' ? 100 : draft.progress} onChange={e => setDraft(d => ({...d, progress: Number(e.target.value)}))} />
                </label>
              </div>
              <label>Materiales
                <BulletTextarea rows={4} value={draft.materials} onChange={materials => setDraft(d => ({ ...d, materials }))} placeholder="Escribe los materiales de tu proyecto..." />
              </label>
              <label>Notas
                <textarea rows={2} value={draft.notes} onChange={e => setDraft(d => ({...d, notes: e.target.value}))} placeholder="Ideas, detalles y avances" />
              </label>
              <div className="kuro-projects-formactions">
                <button type="button" className="kuro-projects-secondary" onClick={() => setFormOpen(false)} disabled={saving}>Cancelar</button>
                <button type="submit" className="kuro-projects-primary" disabled={!ownerId || saving || imageBusy || !draft.name.trim()}><Check size={17}/>{saving ? 'Guardando...' : 'Guardar proyecto'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}