import { useCallback, useEffect, useRef, useState } from 'react';
import { useWs } from '../context/WsContext.jsx';
import { radioChirp, speak, unlockAudio } from '../alerts.js';

const MAX_SECONDS = 15;
// Prefer MP4/AAC: iPhones record it and every phone can play it back.
const MIME_CHOICES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];

function pickMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of MIME_CHOICES) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      // ignore
    }
  }
  return '';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// Tap to start talking, tap again to send (or it sends by itself after 15 seconds).
export function usePushToTalk({ voiceOnRef }) {
  const { send, subscribe } = useWs();
  const [recording, setRecording] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(MAX_SECONDS);
  const [status, setStatus] = useState(''); // short note for the driver
  const [incoming, setIncoming] = useState(null); // clip now playing: { nickname, target, cruiseName }

  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const targetRef = useRef({ target: 'nearby', cruiseId: null });
  const timerRef = useRef(null);
  const queueRef = useRef([]);
  const playingRef = useRef(false);

  const supported = typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && pickMime() !== null;

  const stop = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state === 'recording') rec.stop();
  }, []);

  const start = useCallback(
    async ({ target = 'nearby', cruiseId = null } = {}) => {
      if (recording) return;
      unlockAudio();
      setStatus('');
      targetRef.current = { target, cruiseId };
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        setStatus('Microphone blocked. Allow it in your phone settings to use push-to-talk.');
        return;
      }
      const mime = pickMime();
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
      chunksRef.current = [];
      rec.ondataavailable = (e) => e.data && e.data.size && chunksRef.current.push(e.data);
      rec.onstop = async () => {
        clearInterval(timerRef.current);
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        const type = (rec.mimeType || mime || 'audio/webm').split(';')[0];
        const blob = new Blob(chunksRef.current, { type });
        if (blob.size < 1500) {
          setStatus('Too short. Tap, talk, then tap again to send.');
          return;
        }
        try {
          const audio = await blobToBase64(blob);
          send({ type: 'ptt', audio, mime: type, ...targetRef.current });
          setStatus('Sending…');
        } catch {
          setStatus("Couldn't send that clip. Try again.");
        }
      };
      recorderRef.current = rec;
      rec.start();
      radioChirp();
      setRecording(true);
      setSecondsLeft(MAX_SECONDS);
      const startedAt = Date.now();
      timerRef.current = setInterval(() => {
        const left = MAX_SECONDS - Math.floor((Date.now() - startedAt) / 1000);
        setSecondsLeft(Math.max(0, left));
        if (left <= 0) stop();
      }, 250);
    },
    [recording, send, stop]
  );

  // Play incoming clips one after another: chirp, the sender's name, then the clip.
  const playNext = useCallback(() => {
    const clip = queueRef.current.shift();
    if (!clip) {
      playingRef.current = false;
      setIncoming(null);
      return;
    }
    playingRef.current = true;
    setIncoming(clip);
    radioChirp();
    if (voiceOnRef.current) speak(clip.nickname);
    const audio = new Audio(`data:${clip.mime};base64,${clip.audio}`);
    const done = () => setTimeout(playNext, 400);
    audio.onended = done;
    audio.onerror = done;
    setTimeout(() => {
      audio.play().catch(done);
    }, 900);
  }, [voiceOnRef]);

  useEffect(() => {
    const unsubs = [
      subscribe('ptt:clip', (clip) => {
        if (queueRef.current.length >= 5) return; // don't pile up a backlog of old clips
        queueRef.current.push(clip);
        if (!playingRef.current) playNext();
      }),
      subscribe('ptt:sent', ({ target, heardBy }) => {
        setStatus(
          heardBy > 0
            ? `Sent to ${heardBy} driver${heardBy === 1 ? '' : 's'}${target === 'cruise' ? ' in your cruise' : ' nearby'}.`
            : target === 'cruise'
              ? 'Sent, but nobody from your cruise is online right now.'
              : 'Sent, but no drivers are within 10 miles right now.'
        );
      }),
    ];
    return () => unsubs.forEach((fn) => fn());
  }, [subscribe, playNext]);

  // Clear the little status note after a few seconds.
  useEffect(() => {
    if (!status) return undefined;
    const t = setTimeout(() => setStatus(''), 5000);
    return () => clearTimeout(t);
  }, [status]);

  useEffect(() => () => clearInterval(timerRef.current), []);

  return { supported, recording, secondsLeft, status, incoming, start, stop };
}
