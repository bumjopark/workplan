import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

const minimum = 180;
const maximum = (viewport: number) => Math.max(minimum, Math.min(960, viewport - 96));
const defaultWidth = (viewport: number) =>
  viewport <= 640 ? 200 : viewport <= 760 ? 496 : viewport >= 1800 ? 652 : 582;
const clamp = (value: number, viewport: number) => Math.round(Math.max(minimum, Math.min(maximum(viewport), value)));

type Options = {
  workspace: string;
  preferred: number | null;
  persist: (width: number | null) => void;
  disabled: boolean;
  lock: (busy: boolean) => void;
};
type Gesture = { pointerId: number; x: number; width: number; current: number; element: HTMLDivElement };

export function useInfoColumnWidth({ workspace, preferred, persist, disabled, lock }: Options) {
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const [preview, setPreview] = useState<number | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const width = clamp(preview ?? preferred ?? defaultWidth(viewport), viewport);
  const active = preview !== null;
  const finish = (cancel: boolean) => {
    const current = gesture.current;
    if (!current) return;
    gesture.current = null;
    if (!cancel && current.current !== current.width) persist(current.current);
    setPreview(null);
    lock(false);
    if (current.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId);
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => {
    const resize = () => {
      finishRef.current(true);
      setViewport(window.innerWidth);
    };
    const cancel = () => finishRef.current(true);
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !gesture.current) return;
      event.preventDefault();
      event.stopPropagation();
      finishRef.current(true);
    };
    window.addEventListener('resize', resize);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape, true);
      finishRef.current(true);
    };
  }, [workspace]);

  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0 || gesture.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      width,
      current: width,
      element: event.currentTarget,
    };
    setPreview(width);
    lock(true);
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    current.current = clamp(current.width + event.clientX - current.x, viewport);
    setPreview(current.current);
  };
  const pointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (gesture.current?.pointerId !== event.pointerId) return;
    pointerMove(event);
    finish(false);
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || gesture.current) return;
    const step = event.shiftKey ? 40 : 16;
    let next: number | null;
    if (event.key === 'ArrowLeft') next = clamp(width - step, viewport);
    else if (event.key === 'ArrowRight') next = clamp(width + step, viewport);
    else if (event.key === 'Home') next = minimum;
    else if (event.key === 'End') next = maximum(viewport);
    else if (event.key === 'Enter') next = null;
    else return;
    event.preventDefault();
    persist(next);
  };
  const reset = () => {
    if (!disabled && !gesture.current) persist(null);
  };
  return {
    width,
    active,
    minimum,
    maximum: maximum(viewport),
    layout:
      width >= 540 ? 'full' : width >= 420 ? 'compact' : width >= 320 ? 'brief' : width >= 240 ? 'avatars' : 'minimal',
    handleProps: {
      onPointerDown: pointerDown,
      onPointerMove: pointerMove,
      onPointerUp: pointerUp,
      onPointerCancel: () => finish(true),
      onLostPointerCapture: () => finish(true),
      onKeyDown: keyDown,
      onDoubleClick: reset,
    },
  };
}
