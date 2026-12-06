---
title: Literal pool
aka:
- constant pool
definition: Constants stored between functions in the code, loaded with a PC-relative instruction because Thumb instructions can’t hold large values.
status: draft
related:
- lesson:firmware-reverse-engineering/arm-thumb-basics
- term:thumb
---
Disassemblers usually show the load as ldr r0, =0x40034000, with the constant looked up. Literal pools decoded as instructions look like garbage.
