---
title: Stack canary
aka:
- Stack cookie
definition: A random value placed before a function’s return address and checked before returning, to detect stack buffer overflows.
status: draft
related:
- lesson:embedded-security/memory-protection
- term:stack
- term:mpu
---
A linear overflow must overwrite the canary to reach the return address. A canary that is fixed or predictable can simply be written back.
