import { useEffect, useRef } from 'react';
import { createPosterRecovery } from '../utils/posterRecovery.js';

function PosterImage(props) {
  const recovery = useRef(null);
  useEffect(() => () => {
    recovery.current?.dispose(); recovery.current = null;
  }, []);
  return <img {...props}
    onError={event => {
      recovery.current ??= createPosterRecovery();
      recovery.current.onError(event);
    }} />;
}

export default function RecoveringPoster({ src, srcSet, ...props }) {
  // A new movie owns a new retry lifecycle, even when its parent card is reused.
  return <PosterImage key={`${src}|${srcSet || ''}`} {...props} src={src} srcSet={srcSet} />;
}
