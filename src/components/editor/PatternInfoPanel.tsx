import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { FileText, Upload, Trash2 } from 'lucide-react';
import { EMPTY_PATTERN_INFO } from '../../services/bookPatternInfoService';
import type { BookPatternInfo } from '../../services/bookPatternInfoService';
import { loadCloudPatternInfo, saveCloudPatternInfo, uploadCloudPatternPdf, downloadCloudPatternPdf, removeCloudPatternPdf } from '../../services/cloudPatternInfoService';
import '../../styles/patternInfo.css';
import BulletTextarea from './BulletTextarea';

type Props = { bookId: string; ownerId: string };
type SaveStatus = 'loading' | 'saved' | 'pending' | 'saving' | 'error';

// Serializa las operaciones de cada libro incluso al cambiar de pestaña
// y volver a abrir su información dentro de la misma sesión del navegador.
const queues = new Map<string, Promise<void>>();
function enqueue(key: string, action: () => Promise<void>): Promise<void> {
  const task = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(action);
  queues.set(key, task);
  const clean = () => { if (queues.get(key) === task) queues.delete(key); };
  void task.then(clean, clean);
  return task;
}

export default function PatternInfoPanel(props: Props) {
  return <PatternInfoForm key={`${props.ownerId}:${props.bookId}`} {...props} />;
}

function PatternInfoForm({ bookId, ownerId }: Props) {
  const key = `${ownerId}:${bookId}`;
  const [info, setInfo] = useState<BookPatternInfo>({ ...EMPTY_PATTERN_INFO });
  const [pdfName, setPdfName] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false); // Solo operaciones PDF.
  const [message, setMessage] = useState('Cargando información...');
  const [status, setStatus] = useState<SaveStatus>('loading');
  const latest = useRef<BookPatternInfo>({ ...EMPTY_PATTERN_INFO });
  const revision = useRef(0);
  const saved = useRef(0);
  const queued = useRef(0);
  const timer = useRef<number | null>(null);
  const active = useRef(false);
  const ready = useRef(false);
  const pdfBusy = useRef(false);

  const flush = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    if (!ready.current || revision.current === saved.current || revision.current === queued.current) return;
    const version = revision.current;
    const snapshot = { ...latest.current };
    queued.current = version;
    if (active.current) setStatus('saving');
    void enqueue(key, () => saveCloudPatternInfo(bookId, ownerId, snapshot)).then(() => {
      saved.current = version;
      if (active.current && revision.current === version) setStatus('saved');
    }, error => {
      console.error('Error al guardar información:', error);
      if (queued.current === version) queued.current = saved.current;
      if (revision.current !== version) return;
      if (active.current) setStatus('error');
      else window.alert('No se pudo guardar la última edición de la información del patrón. Comprueba la conexión.');
    });
  }, [key, bookId, ownerId]);

  useEffect(() => {
    let current = true;
    active.current = true;
    // Si acabamos de salir del mismo panel, esperar su último guardado.
    void (queues.get(key) ?? Promise.resolve()).catch(() => undefined)
      .then(() => loadCloudPatternInfo(bookId, ownerId)).then(result => {
        if (!current) return;
        latest.current = result.info;
        setInfo(result.info); setPdfName(result.pdfName);
        ready.current = true; setLoaded(true); setStatus('saved'); setMessage('');
      }).catch(error => {
        console.error(error);
        if (current) { setStatus('error'); setMessage('No se pudo cargar la información. Vuelve a abrir el mini libro.'); }
      });
    const warn = (event: BeforeUnloadEvent) => {
      if (revision.current !== saved.current || pdfBusy.current) {
        event.preventDefault(); event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      current = false;
      active.current = false;
      flush();
      window.removeEventListener('beforeunload', warn);
    };
  }, [key, bookId, ownerId, flush]);

  const update = (field: keyof BookPatternInfo, value: string) => {
    if (!ready.current || latest.current[field] === value) return;
    latest.current = { ...latest.current, [field]: value };
    revision.current += 1;
    setInfo(latest.current); setStatus('pending');
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 800);
  };
  const run = async (action: () => Promise<void>, failure: string) => {
    if (!ready.current || pdfBusy.current) return;
    pdfBusy.current = true; setSaving(true); setMessage('');
    flush();
    try { await enqueue(key, action); } catch (error) {
      console.error(error); if (active.current) setMessage(failure);
    } finally { pdfBusy.current = false; if (active.current) setSaving(false); }
  };
  const uploadPdf = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf') || file.size > 20 * 1024 * 1024) { setMessage('Selecciona un PDF de hasta 20 MB.'); return; }
    void run(async () => { await uploadCloudPatternPdf(bookId, ownerId, file); setPdfName(file.name); setMessage('✓ PDF guardado en la nube'); }, 'No se pudo adjuntar el PDF. Comprueba el archivo y la configuración de Storage.');
  };
  const openPdf = () => run(async () => {
    const pdf = await downloadCloudPatternPdf(bookId, ownerId);
    const url = URL.createObjectURL(pdf.blob);
    const link = document.createElement('a'); link.href = url; link.download = pdf.name;
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }, 'No se pudo descargar el PDF.');
  const removePdf = () => {
    if (!window.confirm('¿Quitar este PDF del mini libro?')) return;
    return run(async () => { await removeCloudPatternPdf(bookId, ownerId); setPdfName(''); setMessage('PDF quitado correctamente.'); }, 'No se pudo quitar el PDF.');
  };

  return (
    <section className="kuro-info">
      <div className="kuro-info-header">
        <h3>♡ Información del patrón</h3>
        <p>
          Guarda los detalles de tu creación de crochet.
        </p>
      </div>

      <form onSubmit={event => { event.preventDefault(); flush(); }}>
        <fieldset disabled={!loaded} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <div className="kuro-info-two-columns">
          <label className="kuro-info-field">
            Categoría

            <input
              value={info.category}
              onChange={event =>
                update('category', event.target.value)
              }
              placeholder="Ej: Amigurumi"
              maxLength={100}
            />
          </label>

          <label className="kuro-info-field">
            Dificultad

            <select
              value={info.difficulty}
              onChange={event =>
                update('difficulty', event.target.value)
              }
            >
              <option value="">Seleccionar</option>
              <option value="Principiante">Principiante</option>
              <option value="Intermedio">Intermedio</option>
              <option value="Avanzado">Avanzado</option>
            </select>
          </label>
        </div>

        <label className="kuro-info-field">
          Descripción

          <textarea
            rows={3}
            value={info.description}
            onChange={event =>
              update('description', event.target.value)
            }
            placeholder="Describe tu patrón..."
          />
        </label>

        <label className="kuro-info-field">
          Materiales

          <BulletTextarea
            rows={5}
            value={info.materials}
            onChange={value => update('materials', value)}
            placeholder={'Ej:\n• Lana rosa\n• Crochet 3 mm\n• Relleno'}
          />
        </label>

        <div className="kuro-info-message" role="status" aria-live="polite">
          {status === 'loading' && 'Cargando información...'}
          {status === 'pending' && 'Cambios pendientes de guardar…'}
          {status === 'saving' && 'Guardando en la nube…'}
          {status === 'saved' && '✓ Información guardada en la nube'}
          {status === 'error' && loaded && (
            <span>
              No se pudo guardar. Conserva esta pestaña abierta.{' '}
              <button type="button" onClick={flush}>Reintentar</button>
            </span>
          )}
        </div>
        </fieldset>
      </form>

      <div className="kuro-info-pdf">
        <h4>
          <FileText size={19} />
          PDF del patrón
        </h4>

        {pdfName ? (
          <div className="kuro-info-pdf-file">
            <span>
              <FileText size={18} />
              {pdfName}
            </span>

            <div className="kuro-info-pdf-actions">
              <button
                type="button"
                onClick={() => void openPdf()}
                disabled={saving || !loaded}
              >
                Descargar
              </button>

              <button
                type="button"
                onClick={() => void removePdf()}
                disabled={saving || !loaded}
                aria-label="Quitar PDF"
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        ) : (
          <p>No hay un PDF adjunto.</p>
        )}

        <label className="kuro-info-upload">
          <Upload size={17} />
          {pdfName ? 'Reemplazar PDF' : 'Adjuntar PDF'}

          <input
            type="file"
            accept=".pdf,application/pdf"
            onChange={uploadPdf}
            disabled={saving || !loaded}
            hidden
          />
        </label>
      </div>

      {message && (
        <p className="kuro-info-message" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
