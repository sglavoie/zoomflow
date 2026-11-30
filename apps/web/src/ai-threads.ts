import type { AskTarget } from './ai-focus';

/** One exchange in a thread. `proposed` marks an answer that came with a diagram change. */
export type ThreadTurn = { question: string; answer: string; proposed?: boolean; at: number };

const KEY = 'zoomflow.ai-threads.v1';
/** Turns kept per thread, and threads kept overall; the oldest go first. */
export const MAX_TURNS = 20;
export const MAX_THREADS = 100;
/** Turns sent back to the AI as conversation, newest last. */
export const CONTEXT_TURNS = 6;
const CONTEXT_ANSWER = 4_000;

type Store = Record<string, { turns: ThreadTurn[]; at: number }>;

const threadKey = (document: string, target: AskTarget) => JSON.stringify([document, target.board, target.kind, target.id]);

function load(storage: Storage | undefined): Store {
  try {
    const value: unknown = JSON.parse(storage?.getItem(KEY) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Store : {};
  } catch { return {}; }
}

function save(storage: Storage | undefined, store: Store) {
  const entries = Object.entries(store).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_THREADS);
  try { storage?.setItem(KEY, JSON.stringify(Object.fromEntries(entries))); }
  catch { /* Storage full or unavailable: threads still work for this visit. */ }
}

const valid = (turn: unknown): turn is ThreadTurn => Boolean(turn) && typeof (turn as ThreadTurn).question === 'string'
  && typeof (turn as ThreadTurn).answer === 'string';

/** Threads of questions about shapes and connections, kept per document in local storage. */
export function aiThreads(storage: Storage | undefined = globalThis.localStorage) {
  return {
    read(document: string, target: AskTarget): ThreadTurn[] {
      const turns = load(storage)[threadKey(document, target)]?.turns;
      return Array.isArray(turns) ? turns.filter(valid) : [];
    },
    append(document: string, target: AskTarget, turn: ThreadTurn) {
      const store = load(storage);
      const key = threadKey(document, target);
      const turns = [...(Array.isArray(store[key]?.turns) ? store[key].turns.filter(valid) : []), turn].slice(-MAX_TURNS);
      store[key] = { turns, at: turn.at };
      save(storage, store);
      return turns;
    },
    clear(document: string, target: AskTarget) {
      const store = load(storage);
      delete store[threadKey(document, target)];
      save(storage, store);
    },
  };
}

/** The recent turns the AI sees as conversation, with long answers shortened. */
export function contextTurns(turns: readonly ThreadTurn[]) {
  return turns.slice(-CONTEXT_TURNS).map(({ question, answer }) => ({ question: question.slice(0, 8_000),
    answer: answer.length > CONTEXT_ANSWER ? `${answer.slice(0, CONTEXT_ANSWER)}…` : answer }));
}
