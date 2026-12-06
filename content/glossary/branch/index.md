---
title: Branch
aka:
- jump
- conditional branch
definition: An instruction that moves execution elsewhere; a conditional branch, such as beq or bne, decides based on the flags set by a comparison.
status: draft
related:
- lesson:firmware-reverse-engineering/finding-a-check
- lesson:firmware-reverse-engineering/patching-firmware
- term:nop
---
Every check ends in a branch. In Thumb, the short conditional branch keeps its condition in four bits, so turning beq (0xD0xx) into bne (0xD1xx) is a one-byte patch.
