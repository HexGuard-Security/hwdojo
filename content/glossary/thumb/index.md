---
title: Thumb
aka:
- Thumb-2
- T32
definition: The compact Arm instruction set Cortex-M processors run, with mostly 16-bit instructions and some 32-bit ones.
status: draft
related:
- lesson:firmware-reverse-engineering/arm-thumb-basics
- term:register
- term:branch
---
Pointers to Thumb code have their lowest bit set, so a function at 0x10000248 is referred to as 0x10000249. A disassembler needs to know it's reading Thumb, not the older 32-bit Arm encoding.
