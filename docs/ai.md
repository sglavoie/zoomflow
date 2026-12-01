# Ask AI about a diagram

The collapsed **Ask AI** panel above the editor can send the current source, active board, diagnostics, and
your prompt to either Claude Code or Codex. Start the local app with `pnpm dev`,
install and sign in to the chosen CLI, select it on the **Settings** tab of **Ask AI**, and click **Send** or press ⌘Enter (Ctrl+Enter on Windows and
Linux) in the prompt. Zoomflow
runs `claude -p` or `codex exec` through a local Vite endpoint. A valid replacement
source becomes one undoable editor edit and updates the preview; questions can
return an answer without changing the diagram. Invalid D2 and CLI errors appear
beside the form, leaving your source untouched. If you edit the diagram while a
request is running, its replacement is discarded. Switching the pane to another
document cancels the request, says so, and keeps the prompt for retry. The AI endpoint is
available only on a local Vite dev or preview server, not in exported HTML or a
static build; there the panel explains that AI needs `pnpm dev` and stays disabled.
The first time the panel opens, it checks the selected CLI's installation and
sign-in before enabling **Send**, and offers **Check again** if unavailable; page
loads never run the CLI. Running requests show
elapsed time and a **Cancel** button; cancellation
stops the local CLI request and keeps the prompt for retry. **Undo AI change** restores
the previous source after an applied change and disappears when you edit or switch
documents; the normal editor undo history remains available. **Source**, **Ask AI**
and **Lint options** are tabs above the editor, and the selected one fills the
source pane, so the AI panel never squeezes the editor. The pane opens on
**Source**. The AI reply, the change summary and **Undo AI change** stay above every
tab; click the change summary to jump to the changed lines in **Source**. The prompt
and Send/Cancel share a compact row above the availability line, including on
phones.

Compiler errors and enabled lint checks across the current document's boards are
included automatically, with severity, rule names, and file locations when available.
Ask **"Fix the diagnostics issues"** without copying the diagnostics into your prompt.
Zoomflow checks pending source edits before sending so the diagnostics match the
submitted source. Imported-file locations are included, though a replacement of
the current document cannot edit those files.

Submitted prompts are saved in this browser's local storage, with the 50 most
recent distinct queries first. Use **Previous queries** below the prompt to load
one, edit it, and click **Send** when ready. History is shared across diagrams and
panes and survives reloading; failed and canceled requests are included.
**Clear history** removes the saved queries without changing the current prompt.
Unfinished prompts are also saved as you type, separately for each pane, and restored
after a refresh. A successful response clears that pane's saved prompt.

Applied edits highlight the affected source lines and show a clickable change count
beside **Undo AI change**. This feedback scrolls into view within the tools on
short screens without moving the editor or keyboard focus. Deletions highlight
their location in the resulting source.
Click the count to focus the first changed line, opening Source on narrow screens.
Highlights remain until **Dismiss highlights**, another source edit, or switching documents;
the Undo action remains available after dismissal. Asking another question keeps
the previous review controls until a new edit supersedes them. Separate edits keep
unchanged lines, selection, and the editor's scroll anchor intact. Large rewrites
may be grouped into a single highlighted region.

Provider and environment fields are on the **Settings** tab, beside **Ask** and **Quiz**; they apply to both.
For Claude Code, the `CLAUDE_CONFIG_DIR` field starts blank: Claude Code then uses
`CLAUDE_CONFIG_DIR` from the shared field below, else the one the local server was
started with, else `~/.claude`. `~` expands to your home directory, and relative
paths resolve from the folder where you ran `pnpm dev`. Typing `~/.claude` in the
field is explicit and overrides the server's own `CLAUDE_CONFIG_DIR`. Both providers accept environment overrides in the shared
field, one literal `NAME=value` per line (blank lines and `#` comment lines are
ignored). Values may contain `=`. A non-blank Claude config field takes precedence over
`CLAUDE_CONFIG_DIR` in the shared field. These values are passed only to the
selected CLI process. The selected provider, config directory, environment text, and
working directory are saved in this browser's local storage as you edit them and
restored after a refresh. Clearing a field saves the blank value too. AI settings
are shared across both panes.
Variables that change which programs or code the CLI loads are refused with an
error naming the line: `PATH`, `NODE_OPTIONS`, `NODE_PATH`, `ELECTRON_RUN_AS_NODE`,
`BASH_ENV`, `ENV`, `HOME`, `LD_*`, `DYLD_*`, every `GIT_*` variable, and similar shell
and interpreter loader settings. Set those in the shell that starts the local server instead.
Zoomflow starts Claude Code with `--setting-sources ''` and Codex with
`--ignore-user-config`, so your own CLI settings, hooks, plugins, CLAUDE.md
instructions and Codex `config.toml` don't affect AI requests; your existing
sign-in still applies.

## Ask about a shape or connection

Right-click a shape, container or connection and choose **Ask AI…**, or focus it and
press **A**, to ask about it without leaving the diagram. A card opens beside it
and follows it as you pan and zoom; on phones it opens as a bottom sheet. The card
names the element and its board path. One-click starters suggest learning
questions such as **Explain this**, **Why does it connect here?**, **What if this
fails?** and **Quiz me on this**; type your own and press Enter to send
(Shift+Enter adds a line).

The AI still receives the whole source and diagnostics, as with the panel, plus a
description of what you are looking at: the element's label and id, its
container or contents, incoming and outgoing connections with their labels, the
board breadcrumb, and what it opens. A drill-down board is summarized by its shapes
and connections. In a folder project, a file the shape links to is included whole
when it is under 60,000 characters; larger files are named only. Answers render as
Markdown, as plain document content: they never add markup or live links.

Each element keeps its own thread. Follow-up questions send the last six
exchanges back to the AI, so "what happens if it fails?" builds on the previous
answer. Threads are saved in this browser's local storage per document, element and
board (the 100 most recently used threads, 20 exchanges each), and come back when
you ask about the same element again. **Clear thread** removes one. A thread
follows the element's id: renaming a shape's label keeps it, while changing its
id starts a new one.

Questions never change the diagram on their own. When an answer suggests a change,
**Apply change** checks that the new source compiles and applies it as one
undoable edit, with the panel's highlights and **Undo AI change**. If you edit the
diagram after asking, the button is disabled; ask again for a change that fits.
Escape cancels a running question, or closes the card and returns focus to the
element. **Open in AI panel** moves the question to the **Ask AI** tab of the source pane.

**Pin as note** writes the latest answer as the element's D2 `tooltip`, shortened
to one plain line of up to 400 characters, so it shows on hover in the preview
and in exported HTML, where live AI is not available. If the element already has a
note, a second click confirms replacing it. Notes can be pinned only on boards
written in D2: a flow or mind map board is rewritten from its builder form, so a
note would turn it into custom D2, and the button explains this instead.

Without the local server, **Ask AI…** still opens the card, which explains that AI
needs `pnpm dev`.

## Quiz yourself

Open the **Ask AI** tab and choose **Quiz** to test yourself on
the whole document. A session visits each board in turn, from the root down
through its detail boards, and the canvas moves with it. Boards with fewer than
two shapes are left out. For each board the AI writes three to six questions,
about one per three shapes, putting first the shapes you missed or have not seen
yet. Questions come in four formats:

Before starting, **Tailor this quiz** sets its direction:

- **Start from** picks where the quiz begins: **Whole diagram**, or one board and
  the boards it opens below it. It follows the board on view until you choose,
  so open a board and switch to the Quiz tab to quiz just that part.
- **Focus** (optional) names what you want to practise, such as "what happens when
  a payment fails". Every question is then about it, including on boards you
  already know well, and boards with nothing on it are skipped quietly.
- **Question formats** picks which of the four formats below to use; at least one
  stays checked. Boards that can't take any chosen format, such as next-step
  questions on a board without connections, are skipped.

These choices are remembered per document, and a resumed or continued quiz keeps
them. The focus shows above each question.

- **Name the hidden shape**: every shape label on the board is replaced by a soft
  bar, and the shape being asked about glows. Type its label; the letters appear
  inside the shape as you type. Case, accents and
  punctuation don't count, and longer labels allow a typo or two. Each label comes
  back once answered, and the whole board fills back in before the other
  questions. The source editor is blurred while labels are hidden, since it would
  give them away, and so is the minimap.
- **What comes next?**: pick the step after the glowing one, or the step a named
  branch such as **No** leads to. The arrows leaving the glowing shape are hidden
  until you answer. Steps that also come next on another branch are never offered
  as wrong answers.
- **Multiple choice**: pick the shape a description fits. The answer does not
  glow.
- **Explain in your words**: answer in your own words. The AI grades this one as
  correct, partly right or incorrect, and says what was right and what was
  missing.

The AI only writes the questions. Each one has to name real shapes on the board,
and questions that don't are dropped. The app then works out the answers to the
first three formats from the diagram itself, so a hidden label, next step or
choice can't be marked wrong when it is right. Wrong options the AI suggests that
aren't on the board are replaced with other shapes from it. If a typed label was
marked wrong but you know it was right (a synonym, say), choose **I was right**.

Each question takes over the canvas. The camera moves to the shapes it is about,
and the rest of the board dims. For the two pick formats, the options are numbered
on the canvas: click a numbered shape, or press its number, or choose it in the
panel. A click on a shape during a question never opens its board or selects it
for editing. Each new board opens with its name over the canvas. The AI writes the
next board's questions while you answer this one's, so moving on doesn't wait.

After you answer, the right shapes glow green and a wrong pick shakes and glows
red. A hidden label fades back in, and on a next-step question the arrow to the
answer lights up. The card shows the right answer and a short explanation. A missed
question comes back once, later on the same board. **Ask why** opens the Ask AI card
on that element with a follow-up question ready to send. **Skip question**,
**Skip board** and **End quiz** are always available.

With a keyboard, press **1**–**9** to pick an option, **S** to skip a question, and
**N** or **Enter** for the next one. Keys don't apply while you are typing an
answer. Motion follows your system's reduced-motion setting.

What you know is saved per document in this browser's local storage, for the 50
most recently quizzed documents. Two right answers in a row make a shape *known*.
A miss makes it one to review until you get it right twice again. The Quiz tab
lists progress per board and the shapes to review. A board whose shapes are all
known gets a single quick check, or is skipped if you answered on it within the
last day. **Reset progress** clears a document's record. **End quiz**, a reload or
switching documents keeps your place: **Resume** returns to the same board and
question. In a folder project, the summary at the end offers **Continue in** each
project file the document links to, carrying your score into that file's boards.

Quiz requests answer from the diagram alone, even with **Full access** on. Like the
rest of AI, the Quiz tab needs the local server and explains this without it.

## Full access

By default the AI answers from the diagram source and diagnostics, so it can't answer
requests that need your files, such as "diagram the latest five features in this
repository". Check **Full access (bypass permissions)** on the **Settings** tab to let
it read and change files and run commands without asking: Zoomflow starts Claude
Code with `--dangerously-skip-permissions` and Codex with
`--dangerously-bypass-approvals-and-sandbox`. The CLI starts in the **Working
directory** field, or, when that is blank, in the folder where you ran `pnpm dev`.
`~` expands to your home directory, and relative paths resolve from that folder.
A missing directory is reported before the CLI starts. Requests with full access
may run for up to 10 minutes instead of 3. Diagram changes still arrive as one
undoable editor edit. The setting is kept only in the current page and starts
off on every load.

## Security

The AI endpoint answers only connections from this computer (a loopback address)
that also name a local host and, when sent by a browser, come from the Zoomflow page
itself. Treat the diagram as untrusted input: a `.d2` file you opened can contain
text written to steer the AI, such as instructions in comments or labels. Review
proposed changes before keeping them. Claude Code runs without tools, but Codex runs
in its read-only sandbox, which can still read files on this computer, so a
manipulated request could quote local file contents in its reply. With **Full
access** on, a manipulated request could change or delete files, run any command
or send data elsewhere. Use it only with diagrams you trust.

## Error feedback

An unavailable server, an availability check without an answer within 7 seconds
(longer than the server's own 5-second CLI check, so its explanation arrives first),
or a malformed response shows
a recovery action beside the prompt. Technical diagnostics are kept in a collapsed
**Technical details** section. **Check again** retries availability; successful
checks clear the previous error details. Failed requests keep your prompt and source.

[Back to the workspace guide](workspace.md)
