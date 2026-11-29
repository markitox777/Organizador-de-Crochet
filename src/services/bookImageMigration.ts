import { supabase } from '../lib/supabase';
import { BOOK_IMAGE_BUCKET } from './bookImageService';

type Payload = Record<string, unknown>;
const object = (v: unknown): v is Payload => !!v && typeof v === 'object' && !Array.isArray(v);
const legacy = (v: unknown): v is string => typeof v === 'string' && /^data:image\//i.test(v);
async function ownerCheck(owner: string) {
  const { data, error } = await supabase.auth.getUser();
  if (error || !owner || data.user?.id !== owner) throw new Error('La cuenta cambió.');
}

// Copia los bytes originales, sin recomprimir imágenes existentes.
async function uploadOriginal(value: string, owner: string, book: string, kind: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(owner) || !/^[a-zA-Z0-9_-]+$/.test(book)) throw new Error('Identificador inválido.');
  if (!/^data:image\/(jpeg|png|webp);base64,/i.test(value)) throw new Error('Formato antiguo no compatible. Se conserva el original.');
  const blob = await (await fetch(value)).blob();
  const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as Record<string,string>)[blob.type];
  if (!ext || !blob.size || blob.size > 5 * 1024 * 1024) throw new Error('Imagen fuera del límite del bucket. Se conserva el original.');
  const path = `${owner}/${book}/${kind}-${crypto.randomUUID()}.${ext}`;
  await ownerCheck(owner);
  const bucket = supabase.storage.from(BOOK_IMAGE_BUCKET);
  const { error } = await bucket.upload(path, blob, { contentType: blob.type, upsert: false });
  if (error) throw error;
  const verified = await bucket.download(path);
  if (verified.error || !verified.data) throw new Error('No se pudo verificar la imagen subida.');
  const a = new Uint8Array(await blob.arrayBuffer());
  const b = new Uint8Array(await verified.data.arrayBuffer());
  if (a.length !== b.length || a.some((byte, i) => byte !== b[i])) throw new Error('La copia de imagen no coincide con el original.');
  return `kurotex-image:${path}`;
}

export async function migrateLegacyBookImages(owner: string, progress: (message: string) => void, shouldContinue: () => boolean = () => true) {
  const checkActive = () => { if (!shouldContinue()) throw new Error('Migración cancelada.'); };
  checkActive();
  await ownerCheck(owner);
  checkActive();
  const { data: list, error } = await supabase.rpc('kurotex_legacy_image_books', { p_owner_id: owner });
  if (error) throw error;
  let migrated = 0, images = 0, skipped = 0;
  const failures: string[] = [];
  for (const [index, item] of ((list ?? []) as { id: string }[]).entries()) {
    checkActive();
    await ownerCheck(owner);
    checkActive();
    progress(`Revisando mini libro ${index + 1} de ${list?.length ?? 0}…`);
    try {
      const { data: row, error: readError } = await supabase.from('kurotex_books').select('data,updated_at').eq('user_id', owner).eq('id', item.id).single();
      if (readError || !row || !object(row.data)) throw readError ?? new Error('Datos inválidos.');
      const payload: Payload = { ...row.data };
      let count = 0;
      const cache = new Map<string, string>();
      const convert = async (value: string, kind: string) => {
        checkActive();
        const key = `${kind}:${value}`;
        let ref = cache.get(key);
        if (!ref) { ref = await uploadOriginal(value, owner, item.id, kind); cache.set(key, ref); }
        count++;
        return ref;
      };
      if (legacy(payload.cover)) payload.cover = await convert(payload.cover, 'cover');
      if (Array.isArray(payload.pages)) {
        const pages: unknown[] = [];
        for (const page of payload.pages) {
          if (!object(page) || !Array.isArray(page.elements)) { pages.push(page); continue; }
          const elements: unknown[] = [];
          for (const el of page.elements) {
            elements.push(object(el) && el.type === 'image' && legacy(el.content)
              ? { ...el, content: await convert(el.content, 'page') } : el);
          }
          pages.push({ ...page, elements });
        }
        payload.pages = pages;
      }
      if (!count) { skipped++; continue; }
      checkActive();
      await ownerCheck(owner);
      checkActive();
      const timestamp = new Date(Math.max(Date.now(), Date.parse(row.updated_at) + 1)).toISOString();
      const result = await supabase.from('kurotex_books').update({ data: payload, updated_at: timestamp })
        .eq('user_id', owner).eq('id', item.id).eq('updated_at', row.updated_at).select('id').maybeSingle();
      if (result.error || !result.data) throw result.error ?? new Error('El libro cambió durante la migración.');
      migrated++; images += count;
    } catch (e) {
      checkActive();
      failures.push(`${item.id}: ${e instanceof Error ? e.message : object(e) && typeof e.message === 'string' ? e.message : 'Error de migración'}`);
    }
  }
  checkActive();
  await ownerCheck(owner);
  return { migrated, images, skipped, failures };
}
