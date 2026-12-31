import { RefObject, useEffect, useRef } from 'react';

/** Plays a live stream in the video element the returned ref is put on. */
export const useStreamVideo = (
  stream: MediaStream | undefined,
): RefObject<HTMLVideoElement | null> => {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== (stream ?? null)) video.srcObject = stream ?? null;
    if (stream) video.play().catch(() => {});
  }, [stream]);

  return videoRef;
};
