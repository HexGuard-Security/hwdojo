---
title: "Fuzzing"
aka:
- "Fuzz testing"
definition: "Finding bugs by running a program over and over with generated inputs and watching for crashes."
status: draft
related:
- lesson:advanced-firmware-reverse-engineering/fuzzing-embedded-code
- term:rehosting
---
Coverage-guided fuzzers keep inputs that reach new code. On microcontrollers, memory corruption often doesn't crash, so detection has to be added.
