// TSX · QrCode.tsx · a QR Code on the screen · React
import { useMemo } from "react";
import { QUIET, qrCode, runs } from "../lib/qrCode";

/** Dark on white in both themes, with the border that a camera needs. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, drawing } = useMemo(() => {
    const squares = qrCode(text);
    return {
      size: squares.length + QUIET * 2,
      drawing: runs(squares).map(({ x, y, length }) => `M${x + QUIET} ${y + QUIET}h${length}v1h-${length}z`).join(""),
    };
  }, [text]);

  return (
    <svg className="qr-code" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={drawing} fill="#000" />
    </svg>
  );
}
