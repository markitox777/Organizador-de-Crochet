import { supabase } from '../lib/supabase';

/**
 * Kurotex — almacenamiento de pedidos (Etapa 2: vinculación directa de mini libros).
 * Los pedidos se guardan de forma independiente de los proyectos y mini libros.
 * No modifica ninguna de las bases de datos existentes.
 */

export type OrderStatus =
  | 'pendiente'
  | 'en_proceso'
  | 'listo'
  | 'entregado'
  | 'cancelado';

export type PaymentStatus = 'pendiente' | 'abono' | 'pagado';

export type CrochetOrder = {
  id: string;
  title: string;
  clientName: string;
  description: string;
  deliveryDate: string; // AAAA-MM-DD; vacío si no hay fecha definida
  price: number; // Pesos chilenos (CLP)
  amountPaid: number; // Total abonado en CLP
  status: OrderStatus;
  notes: string;
  projectId: string | null; // Referencia opcional a Mis proyectos
  bookId?: string | null; // Mini libro elegido directamente, sin depender de la carpeta
  referenceImage?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OrderInput = Pick<
  CrochetOrder,
  | 'title'
  | 'clientName'
  | 'description'
  | 'deliveryDate'
  | 'price'
  | 'amountPaid'
  | 'status'
  | 'notes'
  | 'projectId'
> & { bookId?: string | null; referenceImage?: string | null };

export function getPaymentStatus(order: CrochetOrder): PaymentStatus {
  if (order.price > 0 && order.amountPaid >= order.price) return 'pagado';
  if (order.amountPaid > 0) return 'abono';
  return 'pendiente';
}

const DB_NAME = 'kurotex_orders';
const STORE_NAME = 'orders';
const DB_VERSION = 1;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('No se pudo abrir la base de datos de pedidos.'));
    request.onblocked = () =>
      reject(new Error('La base de datos está bloqueada por otra pestaña.'));
  });
}

export async function getOrders(): Promise<CrochetOrder[]> {
  const db = await openDatabase();
  try {
    const orders = await new Promise<CrochetOrder[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const request = tx.objectStore(STORE_NAME).getAll();
      request.onsuccess = () => resolve(request.result as CrochetOrder[]);
      request.onerror = () =>
        reject(request.error ?? new Error('No se pudieron cargar los pedidos.'));
    });
    return orders.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } finally {
    db.close();
  }
}

async function writeOrder(action: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('No se pudieron guardar los cambios.'));
      tx.onabort = () =>
        reject(tx.error ?? new Error('Se canceló la operación.'));
      try {
        action(tx.objectStore(STORE_NAME));
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

export async function saveOrder(order: CrochetOrder): Promise<void> {
  await writeOrder(store => { store.put(order); });
}

export async function deleteOrder(id: string): Promise<void> {
  await writeOrder(store => { store.delete(id); });
}

export function createOrder(input: OrderInput): CrochetOrder {
  const now = new Date().toISOString();
  return {
    ...input,
    id: crypto.randomUUID(),
    title: input.title.trim(),
    clientName: input.clientName.trim(),
    price: Math.max(0, Math.round(input.price)),
    amountPaid: Math.max(0, Math.round(input.amountPaid)),
    projectId: input.projectId || null,
    bookId: input.bookId || null,
    createdAt: now,
    updatedAt: now,
  };
}

// Acceso privado. IndexedDB se conserva, sin importación automática.
const TABLE = 'kurotex_orders';
const COLUMNS = 'id,title,project_id,book_id,data,created_at,updated_at';
const STATUSES: readonly OrderStatus[] = ['pendiente','en_proceso','listo','entregado','cancelado'];
type Row = { id: string; title: string; project_id: string | null; book_id: string | null; data: unknown; created_at: string; updated_at: string };
async function checkOwner(ownerId: string) {
  const { data, error } = await supabase.auth.getUser();
  if (error || !ownerId || data.user?.id !== ownerId) throw new Error('La sesión cambió. Vuelve a abrir Mis pedidos.');
}
function payloadOf(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Formato de pedido inválido.');
  return value as Record<string, unknown>;
}
const str = (v: unknown) => typeof v === 'string' ? v : '';
const money = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0;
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

function fromRow(row: Row): CrochetOrder {
  const d = payloadOf(row.data);
  return { id: row.id, title: row.title, projectId: row.project_id, bookId: row.book_id,
    clientName: str(d.clientName), description: str(d.description), deliveryDate: str(d.deliveryDate),
    price: money(d.price), amountPaid: money(d.amountPaid), notes: str(d.notes),
    referenceImage: readReferenceImage(d.referenceImage),
    status: STATUSES.includes(d.status as OrderStatus) ? d.status as OrderStatus : 'pendiente',
    createdAt: row.created_at, updatedAt: row.updated_at };
}
export async function getCloudOrders(ownerId: string): Promise<CrochetOrder[]> {
  await checkOwner(ownerId);
  const { data, error } = await supabase.from(TABLE).select(COLUMNS).eq('user_id', ownerId).order('updated_at', { ascending: false });
  if (error) throw error;
  await checkOwner(ownerId);
  return ((data ?? []) as Row[]).map(fromRow);
}
export async function saveCloudOrder(order: CrochetOrder, ownerId: string, isUpdate = false): Promise<CrochetOrder> {
  await checkOwner(ownerId);
  if (!order.title.trim() || !order.clientName.trim() || !STATUSES.includes(order.status) ||
      !Number.isSafeInteger(order.price) || !Number.isSafeInteger(order.amountPaid) ||
      order.price < 0 || order.amountPaid < 0 || order.amountPaid > order.price) throw new Error('Revisa los datos y montos del pedido.');
  const projectId = order.projectId || null, bookId = order.bookId || null;
  // Las FK compuestas verifican que las referencias pertenezcan al mismo propietario.
  const { data, error } = await supabase.from(TABLE).select(COLUMNS).eq('user_id', ownerId).eq('id', order.id).maybeSingle();
  if (error) throw error;
  const previous = data as Row | null;
  if (isUpdate && (!previous || previous.updated_at !== order.updatedAt)) throw new Error('El pedido cambió o fue eliminado. Recarga la lista antes de editar.');
  if (!isUpdate && previous) throw new Error('Ya existe un pedido con este identificador.');
  const next = { title: order.title.trim(), project_id: projectId, book_id: bookId,
    data: { ...(previous ? payloadOf(previous.data) : {}), clientName: order.clientName.trim(), description: order.description,
      deliveryDate: order.deliveryDate, price: order.price, amountPaid: order.amountPaid, status: order.status, notes: order.notes,
      ...(order.referenceImage !== undefined ? { referenceImage: validateReferenceImage(order.referenceImage) } : {}) },
    updated_at: new Date(Math.max(Date.now(), previous ? Date.parse(previous.updated_at) + 1 : 0)).toISOString() };
  await checkOwner(ownerId);
  const result = previous
    ? await supabase.from(TABLE).update(next).eq('user_id', ownerId).eq('id', order.id).eq('updated_at', previous.updated_at).select(COLUMNS).maybeSingle()
    : await supabase.from(TABLE).insert({ ...next, id: order.id, user_id: ownerId, created_at: order.createdAt }).select(COLUMNS).single();
  if (result.error) throw result.error;
  if (!result.data) throw new Error('El pedido cambió durante el guardado. Recarga la lista.');
  await checkOwner(ownerId);
  return fromRow(result.data as Row);
}
export async function deleteCloudOrder(id: string, ownerId: string): Promise<void> {
  await checkOwner(ownerId);
  const { data, error } = await supabase.from(TABLE).delete().eq('user_id', ownerId).eq('id', id).select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('El pedido ya no existe.');
}
