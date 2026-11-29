import { supabase } from '../lib/supabase';

export const BOOK_IMAGE_BUCKET = 'kurotex-book-images';
const PREFIX = 'kurotex-image:';
const MAX_BYTES = 5 * 1024 * 1024;
type ImageKind = 'cover' | 'page';

async function requireOwner(expectedUserId: string): Promise<void> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !expectedUserId || data.user?.id !== expectedUserId) {
    throw new Error('La sesión cambió. Vuelve a abrir el mini libro.');
  }
}

function validSegment(value: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(value);
}

function ownedPath(reference: string, ownerId: string): string {
  const path = reference.slice(PREFIX.length);
  const parts = path.split('/');
  if (!reference.startsWith(PREFIX) || parts.length !== 3 ||
      parts[0] !== ownerId || !validSegment(parts[1]) ||
      !/^[a-zA-Z0-9_-]+\.(webp|jpg|png)$/.test(parts[2])) {
    throw new Error('Referencia de imagen inválida para esta cuenta.');
  }
  return path;
}

export function isBookImageReference(value: string): boolean {
  return value.startsWith(PREFIX);
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('No se pudo comprimir la imagen.')), type, quality);
  });
}

/** Reduce las dimensiones sin deformar la imagen. No modifica el archivo original. */
export async function compressBookImage(file: Blob, kind: ImageKind): Promise<Blob> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Selecciona una imagen JPG, PNG o WebP.');
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('No se pudo abrir la imagen.'));
      image.src = url;
    });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('Imagen vacía.');
    const limit = kind === 'cover' ? 600 : 1800;
    const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo preparar la imagen.');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await canvasBlob(canvas, 'image/webp', kind === 'cover' ? 0.82 : 0.9);
    if (!['image/webp', 'image/png', 'image/jpeg'].includes(blob.type) || blob.size > MAX_BYTES) {
      throw new Error('La imagen comprimida supera el límite o tiene un formato no admitido.');
    }
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Sube una imagen nueva; devuelve una referencia persistente, nunca una URL temporal. */
export async function uploadBookImage(file: Blob, bookId: string, ownerId: string, kind: ImageKind): Promise<string> {
  await requireOwner(ownerId);
  if (!validSegment(ownerId) || !validSegment(bookId)) throw new Error('Identificador inválido.');
  const blob = await compressBookImage(file, kind);
  const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpg' : 'png';
  const path = `${ownerId}/${bookId}/${kind}-${crypto.randomUUID()}.${ext}`;
  await requireOwner(ownerId);
  const { error } = await supabase.storage.from(BOOK_IMAGE_BUCKET).upload(path, blob, {
    contentType: blob.type, upsert: false,
  });
  if (error) throw new Error(`No se pudo guardar la imagen: ${error.message}`);
  await requireOwner(ownerId);
  return PREFIX + path;
}

/** Obtiene una URL temporal para renderizar. No guardar esta URL en el JSON. */
export async function resolveBookImage(reference: string, ownerId: string): Promise<string> {
  await requireOwner(ownerId);
  if (!isBookImageReference(reference)) return reference; // compatibilidad con imágenes antiguas
  const path = ownedPath(reference, ownerId);
  const { data, error } = await supabase.storage.from(BOOK_IMAGE_BUCKET).createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) throw new Error(`No se pudo abrir la imagen: ${error?.message ?? 'sin URL'}`);
  await requireOwner(ownerId);
  return data.signedUrl;
}

// No se eliminan objetos automáticamente: pueden estar compartidos por páginas duplicadas.
// La migración de imágenes antiguas requiere confirmar primero el guardado de las referencias.
