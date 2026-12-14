import { encodeShareSource, shareURL, shareLinkLimit } from './share-link';
import { setupExportPresentation, type ExportPresentation } from './export-presentation';
import { classifyHref, exportAtlasHtml, exportAtlasZip, exportBoardIds, exportBoardsHtml, exportBoardsZip, exportGlyphSource, exportProjectArchive,
  renderExportBoards, indexBoards, resolveFilePath, type AtlasDocument, type Diagram, type ExportBoard } from '@zoomflow/core';
import type { RenderBoard } from '@zoomflow/viewer';
import { frameExportSvg, prepareExportSvg, rasterizeSvg, offlineViewerScript, offlineViewerStyle } from '@zoomflow/viewer';
import type { DocumentExport, DocumentPane } from './document-pane';
import type { setupExamplePicker } from './example-picker';
import { compilerDiagnostics } from './diagnostics';
import { describeError, displayTitle, plural, safeFilename } from './text';
import { download, downloadSource, downloadProjectSources } from './download';
import { projectIdOf } from './project-files';

/** The project paths of the files a diagram's file links open, in board order. Connections link files too, as
 * the CLI, lint and the atlas map follow them. */
export function linkedFiles(diagram: Diagram, path: string): string[] {
  const paths: string[] = [];
  for (const board of indexBoards(diagram).values()) {
    for (const item of [...board.diagram.shapes, ...board.diagram.connections]) {
      const link = classifyHref(item.link ?? '');
      const target = link.kind === 'file' ? resolveFilePath(path, link.path) : undefined;
      if (target !== undefined && !paths.includes(target)) paths.push(target);
    }
  }
  return paths;
}

/** The header Export menu: diagram exports and source downloads for the active pane. */
export function setupExportMenu(activePane: () => DocumentPane | undefined, picker: () => ReturnType<typeof setupExamplePicker>) {
  const moreToggle = document.querySelector<HTMLButtonElement>('#header-more-toggle')!;
  const moreContent = document.querySelector<HTMLElement>('#header-more-content')!;
  const more = document.querySelector<HTMLElement>('#header-more')!;
  function setMoreOpen(open: boolean) {
    moreContent.hidden = !open;
    moreToggle.setAttribute('aria-expanded', String(open));
    if (open) { void updateThumbnail(); void updateShareLink(); } else { ++thumbnailRevision; ++shareRevision; }
  }
  moreToggle.addEventListener('click', () => {
    if (moreContent.hidden) updateExportLabel();
    setMoreOpen(Boolean(moreContent.hidden));
  });
  document.addEventListener('click', (event) => { if (event.target instanceof Node && !more.contains(event.target)) setMoreOpen(false); });
  more.addEventListener('focusout', (event) => { if (event.relatedTarget instanceof Node && !more.contains(event.relatedTarget)) setMoreOpen(false); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !moreContent.hidden && !document.querySelector('dialog[open]')) {
      event.preventDefault(); event.stopPropagation(); setMoreOpen(false); moreToggle.focus();
    }
  }, { capture: true });

  // The name field shows the name without its extension; changing it renames the draft.
  const nameField = document.querySelector<HTMLInputElement>('#export-name')!;
  const nameHint = document.querySelector<HTMLElement>('#export-name-hint')!;
  function showName() {
    const pane = activePane();
    const project = Boolean(pane?.key && picker().projectName(pane.id));
    nameField.value = pane?.name.replace(/\.d2$/i, '') ?? '';
    nameField.disabled = !pane?.key || project;
    nameHint.textContent = project ? 'Project files keep their file name.' : 'Names the downloaded files.';
  }
  function commitName() {
    const pane = activePane();
    if (pane?.key) pane.rename(nameField.value);
    showName();
  }
  nameField.addEventListener('change', commitName);
  nameField.addEventListener('keydown', (event) => {
    // Enter commits the name and keeps focus in the open menu.
    if (event.key === 'Enter') { event.preventDefault(); commitName(); nameField.select(); }
    // Escape restores the name before the menu closes.
    else if (event.key === 'Escape') showName();
  });

  const exportStatus = document.querySelector<HTMLElement>('#export-status')!;
  const projectDownloadButton = document.querySelector<HTMLButtonElement>('#save-project')!;
  function setExportStatus(message: string, kind: 'info' | 'error' = 'info') {
    exportStatus.textContent = message;
    exportStatus.dataset.kind = kind;
    exportStatus.hidden = !message;
  }
  /** The export menu shows the result while open; the pane's live activity line announces it once. */
  function reportExport(message: string, kind: 'info' | 'error' = 'info', pane = activePane()!) {
    pane.setActivity(message, kind);
    setExportStatus(message, kind);
  }

  const shareButton = document.querySelector<HTMLButtonElement>('#copy-share-link')!;
  const shareHint = document.querySelector<HTMLElement>('#share-link-hint')!;
  let shareRevision = 0;
  let preparedShare: { pane: DocumentPane; source: string; hash: string; url: string } | undefined;
  let encodedSource: { source: string; result: Promise<string> } | undefined;
  function shareMessage(message: string) {
    shareHint.textContent = message;
    shareHint.hidden = !message;
  }
  async function updateShareLink() {
    const revision = ++shareRevision;
    preparedShare = undefined;
    shareButton.disabled = true;
    if (moreContent.hidden) return;
    const pane = activePane();
    if (!pane?.key) { shareMessage('Open a diagram to share it.'); return; }
    if (isProject(pane)) {
      shareMessage('A folder project cannot be shared as a link. Export linked project files as HTML instead.');
      return;
    }
    const source = pane.source;
    const hash = pane.viewer.route.hash;
    shareMessage('Preparing share link…');
    try {
      if (encodedSource?.source !== source) encodedSource = { source, result: encodeShareSource(source) };
      const url = shareURL(await encodedSource.result, location.href, hash);
      if (revision !== shareRevision) return;
      if (url.length > shareLinkLimit) {
        shareMessage('This link exceeds 8,000 characters. Export the diagram as HTML instead.');
        return;
      }
      preparedShare = { pane, source, hash, url };
      shareMessage('');
      shareButton.disabled = false;
    } catch {
      if (revision === shareRevision) shareMessage('Could not prepare a share link. Export the diagram as HTML instead.');
    }
  }
  shareButton.addEventListener('click', async () => {
    const ready = preparedShare;
    const pane = activePane();
    if (!ready || pane !== ready.pane || pane.source !== ready.source || pane.viewer.route.hash !== ready.hash) {
      void updateShareLink();
      return;
    }
    // Prepare before the click so clipboard access retains the browser's user activation.
    try {
      await navigator.clipboard.writeText(ready.url);
      reportExport('Share link copied to clipboard.', 'info', pane);
    } catch { reportExport('Could not copy share link. Check clipboard permission and try again.', 'error', pane); }
  });

  let frameFonts: { text: string; glyphs: Promise<string> } | undefined;
  async function frameImage(pane: DocumentPane, svg: string, options: Parameters<typeof frameExportSvg>[1], dark: boolean) {
    // Connected-canvas captions live outside the compiler's per-board SVGs.
    const captions = svg.includes('zf-layer-label') ? [...new DOMParser().parseFromString(svg, 'image/svg+xml')
      .querySelectorAll('.zf-layer-label')].map((label) => label.textContent ?? '').join('') : '';
    const text = (options.frame ? (options.title ?? '') + (options.subtitle ?? '') : '') + captions;
    if (!text) return frameExportSvg(svg, options, dark);
    if (frameFonts?.text !== text) {
      const glyphs = pane.documentExport!.renderSource(exportGlyphSource([], text)!);
      frameFonts = { text, glyphs };
      void glyphs.catch(() => { if (frameFonts?.glyphs === glyphs) frameFonts = undefined; });
    }
    return frameExportSvg(svg, options, dark, await frameFonts!.glyphs);
  }

  /** Downloads and clipboard copies use the same visible board, theme and hidden-shape choices. */
  async function boardImage(pane: DocumentPane, render: RenderBoard, target: string, dark: boolean, options = presentation.read()) {
    const layers = await pane.viewer.renderVisibleLayers();
    const prepared = await prepareExportSvg(layers ?? await render(target), dark, { standalone: true });
    return { ...prepared, svg: await frameImage(pane, prepared.svg, options, dark), layers: Boolean(layers) };
  }

  document.querySelector<HTMLButtonElement>('#save-source')!.addEventListener('click', () => {
    const pane = activePane()!;
    if (!pane.key) return;
    const name = downloadSource(pane.source, pane.name);
    picker().markDownloadRequested(pane.id);
    pane.setActivity(`Source download started: ${name}`);
  });
  projectDownloadButton.addEventListener('click', () => {
    const pane = activePane()!;
    const name = picker().projectName(pane.id);
    if (!name) return;
    try {
      const { fs, inputPath } = picker().compilation(pane.id);
      fs[inputPath] = pane.source;
      const filename = downloadProjectSources(fs, name);
      reportExport(`Project source download started: ${filename}`);
    } catch (error) { reportExport(`Project source download failed: ${describeError(error)}`, 'error'); }
  });
  const archiveButton = document.querySelector<HTMLButtonElement>('#save-archive')!;
  archiveButton.addEventListener('click', () => {
    const pane = activePane();
    if (!pane?.key) return;
    try {
      const project = picker().archiveSnapshot(pane.id);
      if (!project) return;
      const filename = `${safeFilename(project.name)}.zoomflow.zip`;
      download(new Blob([exportProjectArchive(project)], { type: 'application/zip' }), filename);
      reportExport(`Zoomflow project download started: ${filename}`, 'info', pane);
    } catch (error) { reportExport(`Project download failed: ${describeError(error)}`, 'error', pane); }
  });

  const exportButton = document.querySelector<HTMLButtonElement>('#export')!;
  const copyPngButton = document.querySelector<HTMLButtonElement>('#copy-board-png')!;
  const previewButton = document.querySelector<HTMLButtonElement>('#open-export-preview')!;
  const thumbnail = document.querySelector<HTMLImageElement>('#export-preview img')!;
  const thumbnailCaption = document.querySelector<HTMLElement>('#export-preview figcaption')!;
  const presentation = setupExportPresentation(activePane, () => { refreshPresentation(); void updateThumbnail(); });
  function refreshPresentation() { presentation.refresh(exportFormat.value, currentScope()); }
  let thumbnailRevision = 0;
  let thumbnailKey = '';
  let thumbnailUrl: string | undefined;
  function clearThumbnail() {
    if (thumbnailUrl) URL.revokeObjectURL(thumbnailUrl);
    thumbnailUrl = undefined;
    thumbnail.hidden = true;
    thumbnail.removeAttribute('src');
  }
  async function updateThumbnail() {
    const request = ++thumbnailRevision;
    const pane = activePane();
    const loaded = pane?.documentExport;
    const board = pane?.viewer.currentBoard;
    if (moreContent.hidden) return;
    if (!pane || !loaded || !board || !pane.current) {
      clearThumbnail(); thumbnailKey = '';
      thumbnailCaption.textContent = 'Preview will appear when the diagram is ready.';
      return;
    }
    const format = exportFormat.value;
    const image = format === 'svg' || format === 'png';
    const dark = document.documentElement.dataset.theme === 'dark';
    const settings = presentation.read();
    const interactive = format === 'html';
    const target = currentScope() ? board.target : interactive ? indexBoards(loaded.diagram).get(settings.opening)?.target ?? '' : '';
    const key = JSON.stringify([pane.key, pane.generation, target, scopeChoice.value, format, dark, pane.viewer.documentView, settings]);
    if (key === thumbnailKey && thumbnailUrl) return;
    clearThumbnail();
    thumbnailCaption.textContent = 'Preparing export preview…';
    const view = pane.viewer.exportView(loaded.diagram, loaded.render);
    try {
      const prepared = image ? await boardImage(pane, view.render, board.target, dark, settings)
        : await prepareExportSvg(await view.render(target), dark, { interactive });
      if (!image) prepared.svg = await frameImage(pane, prepared.svg, interactive ? { frame: Boolean(settings.title || settings.subtitle), title: settings.title, subtitle: settings.subtitle } : settings, dark);
      if (request !== thumbnailRevision || moreContent.hidden || pane.documentExport !== loaded || activePane() !== pane) return;
      thumbnailUrl = URL.createObjectURL(new Blob([prepared.svg], { type: 'image/svg+xml' }));
      thumbnail.src = thumbnailUrl;
      thumbnail.hidden = false;
      thumbnailKey = key;
      thumbnailCaption.textContent = image ? 'Your image, with export visibility applied.'
        : interactive ? 'Opening board · explore the export in Open preview.' : 'First board · one image per included board in the ZIP.';
      if (prepared.warnings.length) thumbnailCaption.textContent += ` ${prepared.warnings.join(' ')}`;
    } catch {
      if (request === thumbnailRevision) { clearThumbnail(); thumbnailKey = ''; thumbnailCaption.textContent = 'Preview unavailable. Try opening Export again.'; }
    }
  }
  window.addEventListener('pagehide', () => { ++thumbnailRevision; clearThumbnail(); });
  new MutationObserver(() => void updateThumbnail()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const resetVisibility = document.querySelector<HTMLButtonElement>('#reset-export-visibility')!;
  resetVisibility.addEventListener('click', () => {
    const pane = activePane();
    if (!pane?.key) return;
    pane.viewer.resetExportVisibility();
    reportExport('Export visibility reset for every board in this diagram.');
    exportButton.focus();
  });
  const exportChoices = document.querySelector<HTMLFieldSetElement>('#export-format')!;
  const exportFormat = { get value() { return exportChoices.querySelector<HTMLInputElement>('input:checked')!.value; } };
  const formats = [...exportChoices.querySelectorAll<HTMLInputElement>('input')];
  const scopeChoice = document.querySelector<HTMLSelectElement>('#export-scope-choice')!;
  const branchChoice = scopeChoice.querySelector<HTMLOptionElement>('option[value="branch"]')!;
  const projectChoice = scopeChoice.querySelector<HTMLOptionElement>('option[value="project"]')!;
  const currentScope = () => scopeChoice.value === 'board' || scopeChoice.value === 'branch';
  const formatsFor = (scope: string) => scope === 'board' ? ['html', 'svg', 'png'] : ['html', 'zip', 'png-zip'];
  const isProject = (pane: DocumentPane | undefined) => Boolean(pane?.key && picker().projectName(pane.id));
  let preferred: { scope?: string; format: string } | undefined;
  try {
    const saved = localStorage.getItem('zoomflow.export-format');
    if (saved === 'atlas') preferred = { scope: 'project', format: 'html' };
    else if (saved === 'svg' || saved === 'png') preferred = { scope: 'board', format: saved };
    else if (saved === 'html') preferred = { scope: 'diagram', format: saved };
    else if (saved === 'zip' || saved === 'png-zip') preferred = { format: saved };
    else if (saved) {
      const value = JSON.parse(saved);
      if (['board', 'branch', 'diagram', 'project'].includes(value?.scope) && formatsFor(value.scope).includes(value.format)) preferred = value;
    }
  } catch { /* Exporting works without stored preferences. */ }
  let exporting = false;
  const canExport = () => !exporting && Boolean(activePane()?.documentExport && activePane()!.current);
  function updateExportLabel() {
    const pane = activePane();
    if (document.activeElement !== nameField) showName();
    const documentExport = pane?.documentExport;
    archiveButton.disabled = !pane?.key;
    exportButton.disabled = !canExport();
    resetVisibility.hidden = !pane?.viewer.hasExportVisibilityChoices;
    resetVisibility.disabled = exporting || !documentExport || !pane?.viewer.hasExportVisibilityChoices;
    resetVisibility.title = 'Include every shape on every board of this diagram; keep the current layer layout.';
    const boards = documentExport ? indexBoards(documentExport.diagram) : undefined;
    const board = pane?.viewer.currentBoard;
    const branch = boards && board ? exportBoardIds(boards, board.id, true) : undefined;
    branchChoice.disabled = (branch?.size ?? 0) < 2;
    projectChoice.hidden = projectChoice.disabled = !isProject(pane);
    const wanted = preferred ? preferred.scope ?? (projectChoice.disabled ? 'diagram' : 'project') : undefined;
    const scope = wanted === 'project' && projectChoice.disabled ? 'diagram'
      : wanted === 'branch' && branchChoice.disabled ? 'board'
        : wanted ?? (branchChoice.disabled ? 'board' : 'branch');
    scopeChoice.value = scope;
    const available = formatsFor(scope);
    const format = preferred ? available.includes(preferred.format) ? preferred.format : 'html' : scope === 'branch' ? 'html' : 'svg';
    for (const input of formats) {
      input.closest('label')!.hidden = input.disabled = !available.includes(input.value);
      input.checked = input.value === format;
    }
    const atlas = scope === 'project' && format === 'html';
    const formatName = ({ svg: 'SVG', png: 'PNG', zip: 'SVG ZIP', 'png-zip': 'PNG ZIP', html: atlas ? 'Interactive atlas HTML' : 'Interactive HTML' } as Record<string, string>)[format];
    const summary = document.querySelector('#export-scope')!;
    const image = format === 'svg' || format === 'png';
    const layers = image && pane?.viewer.layerState.enabled ? pane.viewer.layerState.visible : undefined;
    summary.textContent = documentExport
      ? scope === 'project' ? `This file and every file it links to · ${formatName}`
        : scope === 'diagram' ? `Entire diagram · ${plural(boards!.size, 'board')} · ${formatName}`
          : scope === 'branch' ? `${board?.name ?? 'Root'} and sub-boards · ${plural(branch!.size, 'board')} · ${formatName}`
            : layers ? `Visible layers · ${plural(layers.size, 'layer')} · ${formatName}`
              : `Current board: ${board?.name ?? 'Root'} · ${formatName}`
      : pane?.sourceError ? 'Fix source errors to export.' : 'Compile the current source to export a diagram.';
    if (documentExport) {
      const hidden = pane!.viewer.hiddenShapeCount(scope === 'branch' ? branch : scope === 'board' ? layers ?? (board ? [board.id] : []) : undefined);
      if (hidden) summary.textContent += ` · ${plural(hidden, 'hidden shape')} omitted`;
    }
    exportButton.textContent = `Download ${format === 'html' ? atlas ? 'atlas HTML' : 'HTML' : formatName}`;
    copyPngButton.hidden = format !== 'png';
    copyPngButton.disabled = !canExport();
    previewButton.hidden = format !== 'html';
    previewButton.disabled = !canExport();
    refreshPresentation();
    void updateThumbnail();
    void updateShareLink();
  }
  function rememberExportFormat() {
    const scope = scopeChoice.value;
    const format = formatsFor(scope).includes(exportFormat.value) ? exportFormat.value : 'html';
    preferred = { scope, format };
    try { localStorage.setItem('zoomflow.export-format', JSON.stringify(preferred)); } catch { /* Optional preference. */ }
    updateExportLabel();
  }
  exportChoices.addEventListener('change', rememberExportFormat);
  scopeChoice.addEventListener('change', rememberExportFormat);
  exportChoices.addEventListener('click', (event) => {
    // Clicking the automatically selected format is still an explicit choice.
    if (event.target instanceof HTMLInputElement && event.target.checked) rememberExportFormat();
  });

  copyPngButton.addEventListener('click', async () => {
    const pane = activePane();
    const loaded = pane?.documentExport;
    const board = pane?.viewer.currentBoard;
    if (!pane || !loaded || !board || !canExport()) return;
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      reportExport('Clipboard unavailable. Use Download PNG.', 'error', pane);
      return;
    }
    const revision = pane.generation;
    const settings = presentation.read();
    const view = pane.viewer.exportView(loaded.diagram, loaded.render);
    const dark = document.documentElement.dataset.theme === 'dark';
    const canceled = () => pane.generation !== revision || pane.documentExport !== loaded ||
      pane.viewer.currentBoard?.id !== board.id || activePane() !== pane;
    exporting = true;
    updateExportLabel();
    reportExport('Preparing PNG to copy…', 'info', pane);
    let warnings: string[] = [];
    let preparationError: unknown;
    // Start the clipboard write during the click's user activation. The browser
    // awaits this promise while rendering and PNG encoding finish.
    const image = (async () => {
      try {
        const prepared = await boardImage(pane, view.render, board.target, dark, settings);
        warnings = prepared.warnings;
        const png = await rasterizeSvg(prepared.svg);
        if (canceled()) throw new Error('The diagram changed while copying.');
        return png;
      } catch (error) { preparationError = error; throw error; }
    })();
    void image.catch(() => {});
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
      reportExport(warnings.length ? `PNG copied. ${[...new Set(warnings)].join(' ')}` : 'PNG copied to clipboard.',
        warnings.length ? 'error' : 'info', pane);
    } catch (error) {
      const changed = canceled();
      reportExport(changed ? 'Copy canceled because the diagram changed.'
        : `Could not copy PNG: ${describeError(preparationError ?? error)}. Use Download PNG.`,
      changed ? 'info' : 'error', pane);
    } finally { exporting = false; updateExportLabel(); }
  });

  async function performExport(preview = false) {
    const pane = activePane()!;
    const loaded = pane.documentExport;
    const board = pane.viewer.currentBoard;
    if (!loaded || !board || !canExport()) return;
    // Reserve a tab during the click, before compilation, so popup blocking never loses a completed preview.
    const previewWindow = preview ? window.open('about:blank', '_blank') : undefined;
    if (preview && !previewWindow) { reportExport('Allow a new tab to open the preview, or download the HTML file.', 'error', pane); return; }
    if (previewWindow) {
      previewWindow.opener = null;
      previewWindow.document.title = 'Preparing Zoomflow preview';
      previewWindow.document.body.textContent = 'Preparing your interactive diagram…';
    }
    const settings: ExportPresentation = presentation.read();
    const exportRevision = pane.generation;
    const view = pane.viewer.exportView(loaded.diagram, loaded.render);
    const scope = scopeChoice.value;
    exporting = true;
    exportButton.disabled = true;
    copyPngButton.disabled = true;
    previewButton.disabled = true;
    const format = exportFormat.value;
    const atlas = scope === 'project' && format === 'html';
    const pngZip = format === 'png-zip';
    const zip = format === 'zip' || pngZip;
    const formatName = pngZip ? 'PNG ZIP' : format === 'zip' ? 'SVG ZIP' : atlas ? 'atlas' : format.toUpperCase();
    const renderOptions = { extension: pngZip ? 'png' as const : 'svg' as const };
    reportExport(`Preparing ${formatName} ${preview ? 'preview' : 'download'}…`, 'info', pane);
    const dark = document.documentElement.dataset.theme === 'dark';
    const exportName = pane.name.replace(/\.d2$/i, '');
    const htmlPresentation = { title: settings.title || pane.viewer.documentTitle, subtitle: settings.subtitle,
      initialBoard: currentScope() ? board.hash : indexBoards(view.diagram).get(settings.opening)?.hash, startMode: settings.mode };
    const warnings: string[] = [];
    // Interactive HTML follows its reader's color scheme; images keep the theme shown here.
    const interactive = format === 'html';
    const theme = interactive ? undefined : dark;
    const prepareWith = (render: RenderBoard) => async (target: string) => {
      const result = await prepareExportSvg(await render(target), theme, { interactive });
      warnings.push(...result.warnings);
      return interactive ? result.svg : frameImage(pane, result.svg, settings, dark);
    };
    const prepare = prepareWith(view.render);
    const canceled = () => exportRevision !== pane.generation || pane.documentExport !== loaded;
    /** Rasterize one board at a time; board IDs repeat across project files. */
    async function zipDownload(documents: AtlasDocument[], project = false): Promise<Blob> {
      const images = new Map<string, Uint8Array>();
      const key = (file: string, id: string) => JSON.stringify([file, id]);
      if (pngZip) {
        for (const document of documents) {
          for (const board of document.boards) {
            reportExport(`Preparing PNG ZIP: ${document.path ? `${document.path} · ` : ''}${board.path}…`, 'info', pane);
            images.set(key(project ? document.path : '', board.id), new Uint8Array(await (await rasterizeSvg(board.svg)).arrayBuffer()));
          }
        }
      }
      const contents = pngZip ? (board: ExportBoard) => images.get(key(board.file ?? '', board.id))! : undefined;
      return new Blob([project ? exportAtlasZip(documents, contents) : exportBoardsZip(documents[0].boards, contents)], { type: 'application/zip' });
    }
    /** This file and every project file its file links reach, breadth first, each once. */
    async function atlasDocuments(): Promise<AtlasDocument[] | undefined> {
      const { fs, inputPath } = picker().compilation(pane.id);
      fs[inputPath] = pane.source;
      const queue = [inputPath];
      const documents: AtlasDocument[] = [];
      for (const [index, path] of queue.entries()) {
        reportExport(`Preparing ${formatName}: ${path} (${index + 1} of ${queue.length})…`, 'info', pane);
        let file: Pick<DocumentExport, 'diagram' | 'render' | 'diagnostics'> = { ...loaded!, ...view };
        if (index) {
          try { file = await pane.compileProjectFile(path, fs); }
          catch (error) {
            // Links to a file that does not compile stay, marked missing.
            warnings.push(`Left out ${path}: ${compilerDiagnostics(error, fs[path] ?? '', path).map((item) => item.message).join(' ')}`);
            continue;
          }
          file = { ...file, ...pane.viewer.exportView(file.diagram, file.render, `project:${projectIdOf(pane.key!)}:${path}`) };
        }
        if (canceled()) return undefined;
        const boards = await renderExportBoards(file.diagram, prepareWith(file.render), file.diagnostics, { ...renderOptions, path });
        if (canceled()) return undefined;
        documents.push({ path, name: displayTitle(path), boards });
        for (const linked of linkedFiles(file.diagram, path)) if (Object.hasOwn(fs, linked) && !queue.includes(linked)) queue.push(linked);
      }
      return documents;
    }
    try {
      let blob: Blob;
      let name = safeFilename(exportName);
      if (format === 'svg' || format === 'png') {
        const prepared = await boardImage(pane, view.render, board.target, dark, settings);
        warnings.push(...prepared.warnings);
        blob = format === 'png' ? await rasterizeSvg(prepared.svg) : new Blob([prepared.svg], { type: 'image/svg+xml' });
        const authoredName = board.diagram.name || 'Root';
        name += `-${prepared.layers ? 'layers' : authoredName === 'Root' ? 'root' : safeFilename(authoredName)}.${format}`;
      } else if (scope === 'project') {
        const documents = await atlasDocuments();
        if (!documents) {
          previewWindow?.close();
          reportExport('Export canceled because the source changed.', 'info', pane);
          return;
        }
        if (zip) {
          blob = await zipDownload(documents, true);
          name += pngZip ? '-png.zip' : '.zip';
        } else {
          const boards = documents.flatMap((document) => document.boards);
          const glyphSource = exportGlyphSource(boards, htmlPresentation.title + htmlPresentation.subtitle + documents.map((file) => file.path + file.name).join(''));
          const glyphs = glyphSource ? await loaded.renderSource(glyphSource) : undefined;
          blob = new Blob([exportAtlasHtml(documents, { ...htmlPresentation, script: offlineViewerScript(),
            style: offlineViewerStyle, glyphs })], { type: 'text/html' });
          name += '-atlas.html';
        }
      } else {
        const boards = await renderExportBoards(view.diagram, prepare, loaded.diagnostics, {
          ...renderOptions, scope: { board: scope === 'diagram' ? 'root' : board.id, descendants: scope !== 'board' },
        });
        // Shared subsets cover the shell as well as diagram labels, including a one-board export.
        const glyphSource = format === 'html' ? exportGlyphSource(boards, htmlPresentation.title + htmlPresentation.subtitle) : undefined;
        const glyphs = glyphSource ? await loaded.renderSource(glyphSource) : undefined;
        blob = zip ? await zipDownload([{ path: '', name: exportName, boards }])
          : new Blob([exportBoardsHtml(boards, { ...htmlPresentation, script: offlineViewerScript(),
            style: offlineViewerStyle, glyphs })], { type: 'text/html' });
        if (scope === 'board' || (scope === 'branch' && board.id !== 'root'))
          name += `-${safeFilename(board.diagram.name || 'root')}${scope === 'branch' ? '-sub-boards' : ''}`;
        name += zip ? pngZip ? '-png.zip' : '.zip' : '.html';
      }
      if (canceled()) {
        previewWindow?.close();
        reportExport('Export canceled because the source changed.', 'info', pane);
        return;
      }
      if (previewWindow) {
        if (previewWindow.closed) { reportExport('Preview canceled because its tab was closed.', 'info', pane); return; }
        const url = URL.createObjectURL(blob);
        previewWindow.location.replace(url);
        // The loaded page owns its data; release the blob after the tab has had time to navigate.
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else download(blob, name);
      const message = preview ? 'Interactive preview opened in a new tab.' : `Download started: ${name}`;
      const result = warnings.length ? `${message} ${[...new Set(warnings)].join(' ')}` : message;
      reportExport(result, warnings.length > 0 ? 'error' : 'info', pane);
    } catch (error) {
      previewWindow?.close();
      reportExport(`Export failed: ${describeError(error)}`, 'error', pane);
    }
    finally { exporting = false; updateExportLabel(); }
  }
  exportButton.addEventListener('click', () => void performExport());
  previewButton.addEventListener('click', () => void performExport(true));

  return {
    setExportStatus,
    updateExportLabel,
    /** Only project files offer the whole project as a download. */
    showProjectDownload(project: boolean) { projectDownloadButton.hidden = !project; },
  };
}
