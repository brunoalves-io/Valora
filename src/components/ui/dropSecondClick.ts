// TypeScript · ui/dropSecondClick.ts · a press on what was not there when the person aimed, left without effect · React

/** How long something new has to be under the pointer before a press there is a decision about it, in ms. */
export const NOTICED = 700;

type Point = { clientX: number; clientY: number };

const rowAt = ({ clientX, clientY }: Point) => document.elementFromPoint(clientX, clientY)?.closest("tr, li");

/**
 * Called on the first click: whatever is under the pointer by the second half of a double click does not answer to it.
 * With that click and what it asked for, nothing answers either to the same press made again, for lack of an answer or
 * too soon to have noticed it: in the same place or, with the keyboard, on what has the focus now. After another key, or
 * with another row brought there with the wheel, it is not the same press any more.
 */
export function dropSecondClick(first?: Point, answer?: Promise<void> | void) {
  const done = new AbortController();
  const untilDone = { capture: true, signal: done.signal };
  const focused = document.activeElement;
  const row = first && rowAt(first);
  let wheeled = false;
  let until = first ? Infinity : 0;
  const answered = () => { until = performance.now() + NOTICED; };
  if (first) void Promise.resolve(answer).then(answered, answered);

  let dropping = false;
  const drop = (event: MouseEvent) => {
    const byKey = event.detail === 0;
    // A click goes the way of the press it ends. The keyboard only sends the click.
    if (byKey || event.type === "mousedown") {
      const near = first && Math.hypot(event.clientX - first.clientX, event.clientY - first.clientY) < 5;
      const same = byKey ? event.target === focused : near && !(wheeled && rowAt(event) !== row);
      dropping = event.detail > 1 || Boolean(first && same && performance.now() < until);
    }
    if (!dropping) return done.abort();
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener("mousedown", drop, untilDone);
  document.addEventListener("click", drop, untilDone);
  document.addEventListener("keydown", ({ key }) => { if (key !== "Enter" && key !== " ") first = undefined; }, untilDone);
  document.addEventListener("wheel", () => { wheeled = true; }, untilDone);
}
