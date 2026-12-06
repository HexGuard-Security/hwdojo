---
title: Stack
aka:
- call stack
definition: A region of RAM where functions save registers, return addresses and local variables, growing downwards from the stack pointer.
status: draft
related:
- lesson:firmware-reverse-engineering/arm-thumb-basics
- term:register
---
push saves registers on entry and pop restores them on exit. The first word of a Cortex-M vector table is the stack pointer's starting value.
