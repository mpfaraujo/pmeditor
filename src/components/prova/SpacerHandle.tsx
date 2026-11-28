"use client";

import React, { useRef } from "react";
import { GripHorizontal } from "lucide-react";

interface SpacerHandleProps {
  spacerKey: string;
  currentHeight: number;
  maxHeight?: number;
  onChange: (key: string, h: number) => void;
  onCommit?: (key: string, h: number) => void;
}

export function SpacerHandle({ spacerKey, currentHeight, maxHeight = 2000, onChange, onCommit }: SpacerHandleProps) {
  const startY = useRef(0);
  const startH = useRef(0);
  const lastH = useRef(currentHeight);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    startY.current = e.clientY;
    startH.current = currentHeight;
    lastH.current = currentHeight;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!(e.buttons & 1)) return;
    const delta = e.clientY - startY.current;
    const next = Math.max(0, Math.min(maxHeight, startH.current + delta));
    lastH.current = next;
    onChange(spacerKey, next);
  };

  const onPointerUp = () => {
    onCommit?.(spacerKey, lastH.current);
  };

  return (
    <div>
      {currentHeight > 0 && <div style={{ height: currentHeight }} />}
      {/* Altura zero no fluxo: a alça fica sobreposta ao vão (margin-bottom) da
          questão anterior. Se ocupasse espaço, a tela ficaria mais alta que o
          calculado pela paginação (a alça não entra na medição nem na impressão). */}
      <div className="relative h-0 print:hidden">
        <div
          className="absolute left-0 right-0 -top-[15px] flex items-center justify-center h-3 cursor-ns-resize select-none text-gray-300 hover:text-gray-500 hover:bg-gray-50 transition-colors rounded"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          <GripHorizontal size={14} />
        </div>
      </div>
    </div>
  );
}
