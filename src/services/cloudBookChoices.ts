import { supabase } from '../lib/supabase';
export type BookChoice = { id: string; title: string };
export async function requireAccount(): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error('Inicia sesión nuevamente.');
  return data.user.id;
}
// Solo metadatos: evita cargar imágenes, páginas y PDFs de todos los libros.
export async function getCloudBookChoices(ownerId: string): Promise<BookChoice[]> {
  if (await requireAccount() !== ownerId) throw new Error('La sesión cambió.');
  const books: BookChoice[] = [];
  for (let start = 0; ; start += 100) {
    const { data, error } = await supabase.from('kurotex_books').select('id,title')
      .eq('user_id', ownerId).order('id').range(start, start + 99);
    if (error) throw error;
    books.push(...(data ?? []));
    if (!data || data.length < 100) break;
  }
  if (await requireAccount() !== ownerId) throw new Error('La sesión cambió.');
  return books.sort((a,b) => a.title.localeCompare(b.title, 'es-CL'));
}
