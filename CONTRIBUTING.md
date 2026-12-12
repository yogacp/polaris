# Contributing to Polaris

Thanks for helping. Polaris is a Herdr layout and a set of mods, so a change is usually one of: the layout in `layouts/Polaris.json`, one mod in `mods/`, or the docs.

## Before you start

- Open an issue to describe the change, unless it is a small fix or a typo.
- Read the mod's `RECIPE.md`. It lists what the mod does, what it runs and what it reads.
- Security problems go through the private report, not an issue. See [SECURITY.md](SECURITY.md).

## Setup

You need Node.js for the tests and the Herdr desktop app for the checks.

```sh
npm test                               # the tests under tests/
herdr-app check mods/<name>            # the Herdr check for one mod
```

The tests run without Herdr. The mod files import from `herdr` and `gpui-kit` only when Herdr loads them, so keep logic that the tests need in a separate module with no Herdr imports (see `mods/polaris-explorer/icons.js` for an example).

## Making a change

1. Branch from `main`. Do not commit directly to `main`.
2. Keep one logical change per commit, with a subject in the form `type(scope): summary`, for example `fix(explorer): ...`.
3. Add or update tests for the change, and run `npm test`.
4. Run `herdr-app check` on each mod you changed.
5. Open a pull request into `main`, and say what you checked and how.

## Rules for the code

- Run external programs with argument arrays, never with a shell string. Pass paths as arguments.
- Fail closed: if a check errors, deny the action. Do not swallow errors silently.
- Do not add a dependency without saying why in the pull request.
- Do not commit credentials, tokens, personal paths or private notes. Use a placeholder such as `~/Documents/Obsidian` instead of a real vault name.
- Keep the Herdr-derived mods (`polaris-status`, `polaris-tabs`, `polaris-chrome`) under their Apache-2.0 licence and keep their notices in `NOTICE`.

## Docs and screenshots

Update the mod's `RECIPE.md` when behaviour changes. If you change the look, add a screenshot in `preview.png` for that mod, or say in the pull request that you did not.

## Code of conduct

Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).
