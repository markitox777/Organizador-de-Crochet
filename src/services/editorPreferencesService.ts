import { supabase } from '../lib/supabase';

const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

function normalizeColors(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((color): color is string =>
    typeof color === 'string' && COLOR_PATTERN.test(color)
  ).map(color => color.toLowerCase()))].slice(0, 10);
}

async function requireOwner(expectedUserId?: string): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    throw new Error('Debes iniciar sesión para utilizar los colores recientes.');
  }
  if (expectedUserId && data.user.id !== expectedUserId) {
    throw new Error('La cuenta cambió. Vuelve a abrir el editor.');
  }
  return data.user.id;
}

/** Consulta los colores de la cuenta actual, sin recurrir a datos locales. */
export async function getRecentColors(expectedUserId?: string): Promise<string[]> {
  const userId = await requireOwner(expectedUserId);
  const { data, error } = await supabase
    .from('kurotex_editor_preferences')
    .select('recent_colors')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(`No se pudieron cargar los colores: ${error.message}`);
  await requireOwner(userId);
  return normalizeColors(data?.recent_colors);
}

/** Registra un color mediante la función SQL atómica instalada en Supabase. */
export async function rememberColor(color: string, expectedUserId?: string): Promise<string[]> {
  const normalized = color.trim().toLowerCase();
  if (!COLOR_PATTERN.test(normalized)) throw new Error('Color hexadecimal inválido.');
  const userId = await requireOwner(expectedUserId);
  const { data, error } = await supabase.rpc('kurotex_remember_color', {
    p_color: normalized,
  });
  if (error) throw new Error(`No se pudo guardar el color: ${error.message}`);
  await requireOwner(userId);
  return normalizeColors(data);
}
