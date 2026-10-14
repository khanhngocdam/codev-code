# Upstream doc sources — merge base only

`src/content/docs/*.mdx` are the fork's rebranded copies of upstream's English
documentation, pinned to the upstream release named by `version` in
`packages/opencode/package.json`. **Nothing here is built, served, or published.**

## Why they exist

They are a change detector for `git apply -3`. The sync runbook in
[`DIVERGENCES.md`](../../DIVERGENCES.md) drops any path that existed at `FROM` and is
absent from `HEAD`, so while these files were deleted (PR #122) every upstream doc edit
was skipped in silence rather than raising a conflict — the fork went from v1.18.3 to
v1.18.4 without seeing upstream's doc changes at all. With the sources back at their
upstream paths, those edits surface the same way any other divergence does.

## Where the real docs are

The documentation users read lives in
[codev-landing-page](https://github.com/quickbeard/codev-landing-page), under
`content/docs/code/{en,vi}`, converted to that site's MDX pipeline.

**Edit those, not these.** When a sync raises a conflict in this directory, resolve it
here to keep the merge base honest, then carry the substance across by hand. The two
cannot be merged mechanically: the landing-page pages are restructured, use their own
components, and cover a different page set (no `zen`, `go`, `share`, `ecosystem`,
`enterprise`, `custom-tools`, `sdk`, `server` or `plugins`; plus a `desktop` page upstream
has never had).

Because these files track upstream rather than the published site, they will drift behind
it for fork-only features documented after PR #122. That is expected — their job is to
tell you what _upstream_ changed.

## What was not restored

Everything else in this package: `astro.config.mjs`, `config.mjs`, `package.json`,
`public/`, `src/{components,pages,assets,styles,i18n,types}`, `middleware.ts`,
`content.config.ts`, and every translated docs directory. Without them the surviving
`.mdx` files have dangling imports — Starlight components, `../../../config.mjs`,
`../../assets/**` images. That is deliberate; nothing resolves them because nothing
compiles these files.

This directory is also not a workspace member. There is no `package.json`, so `bun
install`, `turbo typecheck` and the release pipeline all ignore it.
