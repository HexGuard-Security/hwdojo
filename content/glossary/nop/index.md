---
title: NOP
aka:
- no-operation
definition: An instruction that does nothing; in Thumb it’s 0xBF00, stored as the bytes 00 BF.
status: draft
related:
- lesson:firmware-reverse-engineering/patching-firmware
- term:branch
- term:thumb
---
Replacing a conditional branch with a NOP makes the code always fall through, a classic two-byte patch for a check.
