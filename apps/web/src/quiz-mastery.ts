import type { AskTarget } from './ai-focus';

/** How well the learner knows an element: never asked, missed last time or not yet sure, or right twice in a row. */
export type MasteryLevel = 'unseen' | 'shaky' | 'known';
export type MasteryRecord = { right: number; wrong: number; streak: number; at: number };

const KEY = 'zoomflow.quiz-mastery.v1';
/** Documents kept; the least recently quizzed go first. */
export const MAX_DOCUMENTS = 50;
/** Right answers in a row that make an element known. */
export const KNOWN_STREAK = 2;

type Store = Record<string, { at: number; elements: Record<string, MasteryRecord> }>;

const elementKey = (target: Pick<AskTarget, 'board' | 'kind' | 'id'>) => JSON.stringify([target.board, target.kind, target.id]);

function load(storage: Storage | undefined): Store {
  try {
    const value: unknown = JSON.parse(storage?.getItem(KEY) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Store : {};
  } catch { return {}; }
}

function save(storage: Storage | undefined, store: Store) {
  const entries = Object.entries(store).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_DOCUMENTS);
  try { storage?.setItem(KEY, JSON.stringify(Object.fromEntries(entries))); }
  catch { /* Storage full or unavailable: the quiz still works for this visit. */ }
}

const isRecord = (value: unknown): value is MasteryRecord => Boolean(value) && typeof value === 'object'
  && ['right', 'wrong', 'streak', 'at'].every(name => typeof (value as Record<string, unknown>)[name] === 'number');

export function levelOf(record: MasteryRecord | undefined): MasteryLevel {
  if (!record) return 'unseen';
  return record.streak >= KNOWN_STREAK ? 'known' : 'shaky';
}

/** Right and wrong answers per shape and connection, kept per document in local storage. */
export function quizMastery(storage: Storage | undefined = globalThis.localStorage) {
  const elements = (document: string) => {
    const found = load(storage)[document]?.elements;
    return found && typeof found === 'object' ? found : {};
  };
  return {
    record(document: string, target: AskTarget, correct: boolean, at = Date.now()): MasteryRecord {
      const store = load(storage);
      const entry = store[document] && typeof store[document].elements === 'object' ? store[document] : { at, elements: {} };
      const key = elementKey(target);
      const previous = isRecord(entry.elements[key]) ? entry.elements[key] : { right: 0, wrong: 0, streak: 0, at };
      const next = correct ? { right: previous.right + 1, wrong: previous.wrong, streak: previous.streak + 1, at }
        : { right: previous.right, wrong: previous.wrong + 1, streak: 0, at };
      entry.elements[key] = next;
      entry.at = at;
      store[document] = entry;
      save(storage, store);
      return next;
    },
    /** Shape levels on one board, by shape id. */
    levels(document: string, board: string): Map<string, MasteryLevel> {
      const levels = new Map<string, MasteryLevel>();
      for (const [key, record] of Object.entries(elements(document))) {
        try {
          const [recordBoard, kind, id] = JSON.parse(key) as [string, string, string];
          if (recordBoard === board && kind === 'shape' && isRecord(record)) levels.set(id, levelOf(record));
        } catch { /* Skip keys this version did not write. */ }
      }
      return levels;
    },
    /** When any element on the board was last answered, if ever. */
    lastChecked(document: string, board: string): number | undefined {
      let last: number | undefined;
      for (const [key, record] of Object.entries(elements(document))) {
        try {
          if ((JSON.parse(key) as string[])[0] === board && isRecord(record)) last = Math.max(last ?? 0, record.at);
        } catch { /* Skip. */ }
      }
      return last;
    },
    clear(document: string) {
      const store = load(storage);
      delete store[document];
      save(storage, store);
    },
  };
}
