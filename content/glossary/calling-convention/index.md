---
title: Calling convention
aka:
- AAPCS
- ABI
definition: The rules for how functions pass arguments and results; on Arm, arguments go in r0–r3 and the result comes back in r0.
status: draft
related:
- lesson:firmware-reverse-engineering/arm-thumb-basics
- lesson:firmware-reverse-engineering/reading-functions
- term:register
---
Because every compiler follows it, a value put in r0 just before a call is that function's first argument, and r0 tested just after it is its result.
