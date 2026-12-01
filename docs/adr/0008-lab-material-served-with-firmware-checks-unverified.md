# Lab material is served with the firmware; Checks run unverified in the browser

A Lab's Step bodies, hints and Checks are Bench-only, and for a Paid Lab they are paid content. So the build never puts them in static output (HTML or JS). It bundles them per Lab into a server-only manifest, and the server returns them together with the patched firmware, behind the same sign-in and access check (ADR 0003). Checks are TypeScript predicates that run in the Learner's browser over tool-observable Bench state (wiring, decoded UART traffic, SWD session events, downloads, board outputs), never raw emulator memory. The browser reports met Steps and the server stores them without verifying. That looks like a hole, but it isn't one: Steps never gate the Flag (ADR 0001), so faking a Check only cheats the Learner's own Step ticks, and the Flag is checked on the server.

## Considered options

- **Checks run on the server.** Rejected: the Bench state lives in the browser, so the server would have to replay or trust a stream of Bench events. That costs a lot to protect something that gates nothing.
- **Step material in the static build, lazy-loaded by the Bench.** Rejected: anyone could fetch a Paid Lab's Steps and hints without a Pass, and it would undo the public/Bench-only split in ADR 0005.
- **A declarative Check language.** Rejected: v1's Checks needed real logic (latching, wiring *and* baud both correct).

## Consequences

- The build fails if any Step body, hint, Check or Flag metadata appears in static output.
- Step progress is a convenience record, never evidence. Nothing (Progress, access, Admin views) may treat it as proof of work.
- Checks see only what the Learner's tools could observe, so "met" means "the Learner did it", not "the chip happens to be in that state".
