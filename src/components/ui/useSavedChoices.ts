// TypeScript · ui/useSavedChoices.ts · fields of a list that are saved as soon as something is chosen in them · React
import { useState } from "react";

/** The last choice of each field, also for a page that was left and opened again while it was being saved. */
const lastTurn = new Map<string, { answered: Promise<void> }>();

const without = <T,>(all: Record<string, T>, key: string) =>
  Object.fromEntries(Object.entries(all).filter(([other]) => other !== key));

/**
 * Each field shows what was chosen at once, and what it had before if that is refused. Several can be saved at the same
 * time. The choices of one field go one after the other, and one that was replaced before it was sent is not sent.
 * `scope` is whose list it is, such as the company: what was chosen in another one does not show here.
 */
export function useSavedChoices<Value extends string>(scope = "") {
  const [choices, setChoices] = useState<Record<string, { value: Value }>>({});
  const [refusals, setRefusals] = useState<Record<string, string>>({});
  const keyOf = (id: string) => `${scope}:${id}`;

  return {
    /** What the field shows. */
    shown: (id: string, saved: Value) => choices[keyOf(id)]?.value ?? saved,
    /** Why the last choice of this field was refused, until another one is made in it. */
    refusal: (id: string): string | undefined => refusals[keyOf(id)],
    forgetRefusals: () => setRefusals({}),
    /**
     * `onSaved` puts the choice in the list, before the field goes back to showing the list. `accepted` tells whether the
     * server took it, and `last` whether it is still what the person wants: only then is there something to say.
     */
    async choose(
      id: string,
      value: Value,
      send: () => PromiseLike<{ error: { message: string } | null }>,
      onSaved: () => void,
    ) {
      const key = keyOf(id);
      const choice = { value };
      const before = lastTurn.get(key);
      let finish = () => {};
      const turn = { answered: new Promise<void>((resolve) => { finish = resolve; }) };
      const isLast = () => lastTurn.get(key) === turn;
      lastTurn.set(key, turn);
      setChoices((current) => ({ ...current, [key]: choice }));
      setRefusals((current) => without(current, key));

      try {
        await before?.answered;
        if (!isLast()) return { accepted: false, last: false };
        const { error } = await send();
        const last = isLast();
        if (!error) onSaved();
        else if (last) setRefusals((current) => ({ ...current, [key]: error.message }));
        return { accepted: !error, last };
      } finally {
        if (isLast()) lastTurn.delete(key);
        setChoices((current) => (current[key] === choice ? without(current, key) : current));
        finish();
      }
    },
  };
}
