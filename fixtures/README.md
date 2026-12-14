# Fixtures

Shared D2 examples and regression fixtures live here. Compiler API contract inputs
are kept beside their assertions in `packages/core/test/d2-contract.test.ts`.

`mixed-transfers.d2` reproduces the connected flow/mind-map canvas used to regress
cross-board dragging: Product → New idea, Pricing → Sign up, and Launched → Short videos.

`atlas/` is a folder project whose files link to each other: `index.d2` opens
`health.d2` and `work/index.d2`, which opens a board of `projects/zoomflow.d2`.
That **Viewer** board is linked from its own file and from `work/index.d2`, so its
backlinks count lists both: open the folder, then `projects/zoomflow.d2` → **Viewer**.
`broken/links.d2` holds deliberately broken file links and is not reachable from
`index.d2`.
