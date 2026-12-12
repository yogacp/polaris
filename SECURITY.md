# Security Policy

## Supported versions

Polaris is a set of configuration files and Herdr mods. Only the latest version on the `main` branch is supported. Fixes land there and are not back-ported.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately: on this repository's **Security** tab, choose **Report a vulnerability**. Only the maintainers can see the report.

Include:

- The file or mod concerned (for example `mods/polaris-explorer/main.js`) and the version or commit.
- What an attacker could do, and what they would need first (a malicious folder name, a crafted plugin, a shared layout, and so on).
- Steps to reproduce, and the output you saw.
- Whether you have already shared the issue with anyone else.

Do not include real tokens, passwords or other credentials in the report. If one was exposed, say where and what kind, and rotate it.

## What to expect

This is a small project with a few maintainers. We aim to acknowledge a report as soon as we can, then to confirm whether it is a vulnerability, and to agree on a fix and a disclosure date with you. We cannot promise fixed response times.

## Scope and design notes

- Mods run external programs only with argument arrays (never through a shell string), and they take paths as arguments instead of building command lines.
- Some mods make network requests or run programs on purpose: the Mermaid CLI installs from npm, the Extensions mod calls the `claude` CLI, and the Preview starts a local Chrome with a debugging port on 127.0.0.1. Each mod's `RECIPE.md` lists what it runs and what it reads.
- Reports about these behaviours are welcome, especially if they can be triggered by content the user does not control (for example a note, a file name or a plugin source).
