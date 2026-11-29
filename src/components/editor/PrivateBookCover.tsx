import { useEffect, useState } from 'react';
import { isBookImageReference, resolveBookImage } from '../../services/bookImageService';

type Props = { reference: string; ownerId: string; alt: string };

export default function PrivateBookCover({ reference, ownerId, alt }: Props) {
  const [resolved, setResolved] = useState<{ reference: string; ownerId: string; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const privateReference = isBookImageReference(reference);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setResolved(null);
    setFailed(false);
    if (!privateReference || !ownerId) return;
    const load = async () => {
      try {
        const url = await resolveBookImage(reference, ownerId);
        if (!active) return;
        setResolved({ reference, ownerId, url });
        setFailed(false);
        timer = setTimeout(load, 45 * 60 * 1000);
      } catch {
        if (active) setFailed(true);
      }
    };
    void load();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [reference, ownerId, privateReference, attempt]);
  const url = privateReference
    ? (resolved?.reference === reference && resolved.ownerId === ownerId ? resolved.url : '')
    : reference;
  if (failed || !url) return <span role="status">{failed ? 'Portada no disponible' : 'Cargando portada...'}</span>;
  return <img src={url} alt={alt} loading="lazy" onError={() => {
    if (privateReference && attempt === 0) setAttempt(1);
    else setFailed(true);
  }} />;
}
