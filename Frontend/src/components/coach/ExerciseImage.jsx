import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { apiOrigin } from '../../api/axios';
import { fetchExerciseImageBlob } from '../../api/endpoints';

/**
 * A picture from the exercise API: { url, auth }. Library photos are public and load straight from the
 * URL (relative URLs are on the API's origin). A gym's own uploads need the signed-in session, so they are
 * fetched and shown from a blob.
 */
function exerciseImageSrc(image) {
  if (!image?.url) return null;
  return /^https?:\/\//i.test(image.url) ? image.url : `${apiOrigin}${image.url}`;
}

export default function ExerciseImage({ image, alt = '', style, fit = 'cover' }) {
  const [blobUrl, setBlobUrl] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!image?.auth) return undefined;
    let alive = true;
    let made = null;
    fetchExerciseImageBlob(image.url)
      .then((res) => {
        made = URL.createObjectURL(res.data);
        if (alive) setBlobUrl(made);
        else URL.revokeObjectURL(made);
      })
      .catch(() => { if (alive) setFailed(true); });
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
      setBlobUrl(null);
    };
  }, [image?.url, image?.auth]);

  const src = image?.auth ? blobUrl : exerciseImageSrc(image);
  const box = { background: '#fff', borderRadius: 8, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', ...style };
  if (!image || failed) {
    return <div style={{ ...box, background: 'var(--bg)' }}><ImageOff size={16} color="var(--t4)" /></div>;
  }
  return (
    <div style={box}>
      {src && (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: fit, display: 'block' }}
        />
      )}
    </div>
  );
}
