import type { D2 } from '@d2lang/d2';
import { separateConnectionLabels } from './connection-labels';
import { diagramFonts } from './fonts';

export class CompilerStartupError extends Error {
  constructor(cause: unknown) { super('The diagram engine could not start.', { cause }); }
}

/** The engine could not run a request: it failed to start, restarted or was closed mid-request.
 * Such failures say nothing about the source being compiled. */
export function isEngineUnavailable(error: unknown) {
  return error instanceof CompilerStartupError
    || error instanceof Error && /^(Workspace closed|D2 instance has been disposed)$/.test(error.message);
}

type Resources = { d2: D2; fonts: Awaited<ReturnType<typeof diagramFonts>> };

/** Cache successful startup, but allow a failed module, worker or font load to retry. */
export function createCompiler(load = async (signal: AbortSignal): Promise<Resources> => {
  const { D2 } = await import('@d2lang/d2');
  signal.throwIfAborted();
  // The pinned worker exposes ready, although its published types omit it.
  // Await initialization separately so startup errors cannot become source errors.
  const d2 = new D2() as D2 & { ready: Promise<void> };
  const abort = () => { void d2.dispose(); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    const [, fonts] = await Promise.all([d2.ready, diagramFonts()]);
    return { fonts, d2: {
      async compile(input, options) {
        const result = await d2.compile(input, options);
        separateConnectionLabels(result.diagram, result.graph);
        return result;
      },
      render: d2.render.bind(d2),
      dispose: d2.dispose.bind(d2),
    } };
  } catch (error) {
    void d2.dispose();
    throw error;
  } finally { signal.removeEventListener('abort', abort); }
}) {
  let pending: Promise<Resources> | undefined;
  let resources: Resources | undefined;
  let disposed = false;
  let revision = 0;
  let startup: AbortController | undefined;
  function reset() {
    ++revision;
    startup?.abort();
    startup = undefined;
    void resources?.d2.dispose();
    resources = undefined;
    pending = undefined;
  }
  return {
    get ready() { return Boolean(resources); },
    get() {
      if (disposed) return Promise.reject(new Error('Workspace closed'));
      const request = revision;
      return pending ??= load((startup = new AbortController()).signal).then((result) => {
        if (disposed || request !== revision) { void result.d2.dispose(); throw new Error('Diagram engine restarted'); }
        resources = result;
        return result;
      }).catch((error) => { if (request === revision) pending = undefined; throw new CompilerStartupError(error); });
    },
    restart: reset,
    dispose() { disposed = true; reset(); },
  };
}
