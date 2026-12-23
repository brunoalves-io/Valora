// TSX · ui/Glass.tsx · the material behind everything that floats · React
import { lens } from "../../lib/liquidGlass";

/**
 * First child of a floating surface, which has a position, `isolation: isolate` and no background.
 * The glass is a sibling of the content and never its parent: a menu opened from inside a surface
 * would otherwise see only that surface behind it, not the page.
 */
export function Glass() {
  return <span className="glass" ref={lens} aria-hidden="true" />;
}
