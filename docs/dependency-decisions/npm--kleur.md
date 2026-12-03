---
package: kleur
ecosystem: npm
verdict: replace-native
decided: 2026-12-02
source_version: 4.1.5
license: MIT
replacement: node:util styleText
revisit: if the CLI needs styles styleText lacks (256-color, hex, RGB)
---

kleur was a runtime dependency used in one file, `src/cli/context.ts`, for
eight fixed styles (bold plus blue/white/cyan, cyan, gray, green, yellow,
red). `util.styleText` with `validateStream: false` covers all of them on
every supported Node version (22.22.2 floor), and the CLI already decides
when to color (TTY, `--no-color`, `NO_COLOR`, output format). Rendered output
is identical; the only byte difference is the order of the two reset codes
after bold-plus-color text. Removing it drops one package from the published
runtime closure. It would be worth revisiting only if the CLI starts needing
styles that styleText does not offer.
