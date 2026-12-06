---
title: Disassembler
aka:
- disassembly
definition: A tool that turns machine code back into assembly instructions, one per line, so a person can read what a program does.
status: draft
related:
- lesson:firmware-reverse-engineering/loading-into-ghidra
- lesson:firmware-reverse-engineering/reading-functions
- term:decompiler
- term:ghidra
---
A disassembler shows exactly what the processor runs. It needs the right processor and base address to decode correctly, and it can mistake data between functions for code.
