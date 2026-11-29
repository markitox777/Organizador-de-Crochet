import { supabase } from '../lib/supabase';

export type ProjectStatus = 'pendiente' | 'en_proceso' | 'pausado' | 'terminado';

export type CrochetProject = {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  progress: number;
  materials: string;
  notes: string;
  /** Precio en pesos chilenos. Opcional para proyectos de versiones anteriores. */
  price?: number;
  bookId?: string | null;
  referenceImage?: string | null;
  createdAt: string;
  updatedAt: string;
};

// Almacenamiento anterior: se conserva para no perder proyectos existentes.
// No se importan automáticamente a ninguna cuenta.
const DATABASE_NAME = 'kurotex_projects';
const STORE_NAME = 'projects';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('No se pudo abrir la base de datos.'));
  });
}

async function runWrite(action: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      action(tx.objectStore(STORE_NAME));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('No se pudieron guardar los cambios.'));
      tx.onabort = () => reject(tx.error ?? new Error('Operación cancelada.'));
    });
  } finally {
    db.close();
  }
}

export async function getProjects(): Promise<CrochetProject[]> {
  const db = await openDatabase();
  try {
    const projects = await new Promise<CrochetProject[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result as CrochetProject[]);
      req.onerror = () => reject(req.error ?? new Error('No se pudieron leer los proyectos.'));
    });
    return projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } finally {
    db.close();
  }
}

export async function saveProject(project: CrochetProject): Promise<void> {
  await runWrite(store => { store.put(project); });
}

export async function deleteProject(id: string): Promise<void> {
  await runWrite(store => { store.delete(id); });
}

// Nueva capa privada de Supabase. Las pantallas deberán pasar el UID de su sesión.
const TABLE = 'kurotex_projects';
const COLUMNS = 'id, name, book_id, data, created_at, updated_at';
const STATUSES: readonly ProjectStatus[] = ['pendiente', 'en_proceso', 'pausado', 'terminado'];

type Payload = Record<string, unknown>;
type ProjectRow = {
  id: string;
  name: string;
  book_id: string | null;
  data: unknown;
  created_at: string;
  updated_at: string;
};

async function checkOwner(ownerId: string): Promise<void> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !ownerId || data.user?.id !== ownerId) {
    throw new Error('La sesión cambió. Vuelve a abrir Mis proyectos.');
  }
}

function readPayload(value: unknown): Payload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('El proyecto tiene un formato de datos inválido.');
  }
  return value as Payload;
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function readPrice(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

// Solo miniaturas rasterizadas; nunca URLs externas ni SVG.
function readReferenceImage(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 180000 &&
    /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
    ? value : null;
}
function validateReferenceImage(value: string | null): string | null {
  if (value === null) return null;
  const image = readReferenceImage(value);
  if (!image) throw new Error('La imagen de referencia no es válida o es demasiado grande.');
  return image;
}

function fromRow(row: ProjectRow): CrochetProject {
  const data = readPayload(row.data);
  const status = STATUSES.includes(data.status as ProjectStatus) ? data.status as ProjectStatus : 'pendiente';
  const progress = typeof data.progress === 'number' && Number.isFinite(data.progress)
    ? Math.max(0, Math.min(100, data.progress)) : 0;
  return {
    id: row.id,
    name: row.name,
    bookId: row.book_id,
    description: readString(data.description),
    status,
    progress: status === 'terminado' ? 100 : progress,
    materials: readString(data.materials),
    notes: readString(data.notes),
    price: readPrice(data.price),
    referenceImage: readReferenceImage(data.referenceImage),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/** Devuelve solo los proyectos de la cuenta indicada. No mezcla datos locales. */
export async function getCloudProjects(ownerId: string): Promise<CrochetProject[]> {
  await checkOwner(ownerId);
  const { data, error } = await supabase.from(TABLE).select(COLUMNS)
    .eq('user_id', ownerId).order('updated_at', { ascending: false });
  if (error) throw new Error(`No se pudieron cargar los proyectos: ${error.message}`);
  await checkOwner(ownerId);
  return ((data ?? []) as ProjectRow[]).map(fromRow);
}

/** Guarda el proyecto y devuelve la versión confirmada por Supabase. */
export async function saveCloudProject(project: CrochetProject, ownerId: string, isUpdate = false): Promise<CrochetProject> {
  await checkOwner(ownerId);
  const name = project.name.trim();
  const price = project.price ?? 0;
  if (!name || !Number.isSafeInteger(price) || price < 0) {
    throw new Error('Escribe un nombre y un precio válido en pesos chilenos.');
  }
  if (!STATUSES.includes(project.status) || !Number.isFinite(project.progress)) {
    throw new Error('El estado o avance del proyecto no es válido.');
  }
  const bookId = project.bookId || null;
  if (bookId) {
    const { data: book, error: bookError } = await supabase.from('kurotex_books')
      .select('id').eq('user_id', ownerId).eq('id', bookId).maybeSingle();
    if (bookError) throw new Error(`No se pudo comprobar el mini libro: ${bookError.message}`);
    if (!book) throw new Error('El mini libro ya no está disponible en tu biblioteca. Selecciona otro o deja el campo vacío.');
  }
  const { data: existing, error: readError } = await supabase.from(TABLE)
    .select(COLUMNS).eq('user_id', ownerId).eq('id', project.id).maybeSingle();
  if (readError) throw new Error(`No se pudo comprobar el proyecto: ${readError.message}`);
  const previous = existing as ProjectRow | null;
  if (isUpdate && !previous) throw new Error('El proyecto ya no existe. Recarga la lista.');
  if (!isUpdate && previous) throw new Error('Ya existe un proyecto con este identificador.');
  // El llamador debe conservar updatedAt de la versión cargada al editar.
  if (previous && previous.updated_at !== project.updatedAt) {
    throw new Error('El proyecto cambió en otro dispositivo. Recarga antes de volver a editar.');
  }
  const payload: Payload = {
    ...(previous ? readPayload(previous.data) : {}),
    description: project.description,
    status: project.status,
    progress: project.status === 'terminado' ? 100 : Math.max(0, Math.min(100, project.progress)),
    materials: project.materials,
    notes: project.notes,
    price,
    ...(project.referenceImage !== undefined ? { referenceImage: validateReferenceImage(project.referenceImage) } : {})
  };
  const previousTime = previous ? Date.parse(previous.updated_at) : 0;
  const updatedAt = new Date(Math.max(Date.now(), previousTime + 1)).toISOString();
  await checkOwner(ownerId);
  const fields = { name, book_id: bookId, data: payload, updated_at: updatedAt };
  const result = previous
    ? await supabase.from(TABLE).update(fields).eq('user_id', ownerId).eq('id', project.id)
      .eq('updated_at', previous.updated_at).select(COLUMNS).maybeSingle()
    : await supabase.from(TABLE).insert({ ...fields, id: project.id, user_id: ownerId,
      created_at: project.createdAt }).select(COLUMNS).single();
  if (result.error) throw new Error(`No se pudo guardar el proyecto: ${result.error.message}`);
  if (!result.data) throw new Error('El proyecto cambió durante el guardado. Recarga e inténtalo nuevamente.');
  await checkOwner(ownerId);
  return fromRow(result.data as ProjectRow);
}

/** El borrado queda limitado al propietario. Conectar a la interfaz solo después de revisar las FK. */
export async function deleteCloudProject(id: string, ownerId: string): Promise<void> {
  await checkOwner(ownerId);
  // Las FK compuestas usan ON DELETE SET NULL para conservar los pedidos.
  await checkOwner(ownerId);
  const { data, error } = await supabase.from(TABLE).delete()
    .eq('user_id', ownerId).eq('id', id).select('id').maybeSingle();
  if (error) throw new Error(`No se pudo eliminar el proyecto: ${error.message}`);
  if (!data) throw new Error('El proyecto ya no está disponible.');
}
