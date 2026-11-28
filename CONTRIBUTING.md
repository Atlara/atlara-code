# Contributing to Atlara Code

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Reporting a bug

Open an issue with the version (Settings → About), your operating system, the model or provider
you used, and the steps to reproduce. Screenshots help.

## Working on the code

```sh
bun install
bun dev [directory]        # run the agent from source against a project folder
bun typecheck              # type-check every package
```

Run a package's own tests from inside that package (`cd packages/core && bun test`); tests are not
run from the repository root.

Atlara Code is a fork of [OpenCode](https://github.com/anomalyco/opencode). Keep Atlara-specific
changes small and easy to find: mark them with an `ATLARA:` comment, and read
[ATLARA_FORK.md](ATLARA_FORK.md) first. A fix that is not specific to Atlara is often better sent
to OpenCode as well.

## Pull requests

- One change per pull request, with a short description of what and why.
- Say how you checked it (type check, tests, or the steps you tried in the app).
- By contributing you agree that your contribution is licensed under the Apache License 2.0.
