# Labs run in the browser on emulated benches with real firmware

Every Lab runs entirely in the browser: the Bench emulates one target board running real compiled firmware, shown as a 2D board view with tool panels. The Learner needs no physical hardware. We picked this over real hardware at the learner's desk (kits, shipping, USB bridges, support load) and over scripted fake targets (inauthentic: dumps and console output would not come from real code). v1 showed in-browser emulation of real firmware works.

## Consequences

- Real-hardware Lab variants are out of scope for the first launch.
- Lab content is limited to targets we can emulate faithfully; choosing and packaging emulators belongs to the labs engine design.
- The full Bench needs a desktop or landscape-tablet screen; phones get a read-only view of the Lab.
