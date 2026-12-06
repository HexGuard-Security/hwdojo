---
title: Register
aka:
- CPU register
definition: One of the processor’s small, fast storage slots; Cortex-M has sixteen 32-bit registers, r0 to r15.
status: draft
related:
- lesson:firmware-reverse-engineering/arm-thumb-basics
- term:calling-convention
- term:stack
---
Some have fixed jobs: sp (r13) is the stack pointer, lr (r14) holds the return address, and pc (r15) is the program counter. Not to be confused with a peripheral's memory-mapped registers, such as a UART's data register.
