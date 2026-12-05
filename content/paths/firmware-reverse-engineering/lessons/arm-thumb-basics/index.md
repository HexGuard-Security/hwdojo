---
title: "ARM Thumb for hardware hackers"
summary: The registers, instructions and calling convention you need to follow a Cortex-M function in a disassembler, without learning the whole instruction set.
minutes: 9
status: draft
---
## Why Thumb

Most microcontrollers in today's devices use an Arm **Cortex-M** core: an RP2040, an STM32, an nRF52, and many more. Cortex-M cores run only the **Thumb** instruction set, a compact encoding where most instructions are 16 bits and some are 32. When you open such a firmware image in a disassembler, Thumb is what you'll read.

You don't need to memorise the instruction set. Reverse engineering needs a reading knowledge of about twenty instructions and one convention. This Lesson covers those.

## Registers

The processor works on sixteen 32-bit registers:

| Register | Role |
| --- | --- |
| `r0`–`r3` | Arguments into a function, and the return value (`r0`) |
| `r4`–`r11` | Working values a function must restore before returning |
| `r12` | Scratch |
| `sp` (`r13`) | The stack pointer |
| `lr` (`r14`) | The link register: where to return to |
| `pc` (`r15`) | The program counter: the instruction being run |

A separate status register holds four **flags** set by comparisons and arithmetic: **N** (negative), **Z** (zero), **C** (carry) and **V** (overflow). Conditional branches read them.

Values are **little-endian**: the 32-bit number 0x12345678 is stored in memory as `78 56 34 12`.

## The instructions you'll meet most

**Moving and arithmetic**

- `movs r0, #5`: put 5 in r0. The `s` means it also sets the flags.
- `adds r0, r1, #1` and `subs r2, r2, #4`: add and subtract.
- `eors r0, r1`: exclusive-or, the heart of most simple obfuscation.
- `lsls r0, r0, #2` and `lsrs`: shift left and right.

**Memory**

- `ldr r0, [r1, #4]`: load the 32-bit word at address r1 + 4 into r0.
- `ldrb r0, [r1, r2]`: load one byte, at r1 + r2.
- `str r0, [r1]` and `strb`: store a word or a byte.
- `ldr r0, [pc, #12]`: load a constant stored in the code nearby, in a **literal pool**. Disassemblers usually show this as `ldr r0, =0x40034000`, with the value already looked up.

**Comparing and branching**

- `cmp r0, #4`: subtract 4 from r0, keep only the flags.
- `beq label`: branch if equal (Z set). `bne` if not equal.
- `bhi`, `bcs`, `blo`, `bls`: unsigned above, above-or-same, below, below-or-same.
- `bgt`, `bge`, `blt`, `ble`: the signed versions.
- `b label`: always branch.

**Calling**

- `bl function`: call. It puts the return address in `lr` and jumps.
- `bx lr`: return.
- `push {r4, r5, lr}` and `pop {r4, r5, pc}`: save registers on entry and restore them on exit. Popping straight into `pc` is a return.

## The calling convention

Compilers for Arm follow one convention (the AAPCS), so every function looks alike:

- **Arguments** arrive in `r0`, `r1`, `r2` and `r3`, in order. More go on the stack.
- **The result** comes back in `r0`.
- A function may wreck `r0`–`r3` and `r12`, but must restore `r4`–`r11` and return to `lr`.

This is what makes code readable. When you see `bl` with `r0` set just before it, `r0` is the first argument. When you see `r0` tested right after it, the code is checking what the function returned.

## Reading a short function

Here is a whole function, as a disassembler shows it, with notes:

```
check_length:
    push    {r4, lr}          ; save r4 and the return address
    movs    r4, r0            ; keep the argument (a pointer to text) in r4
    bl      strlen            ; r0 = strlen(text)
    cmp     r0, #4            ; is the length 4?
    bne     .wrong            ; if not, go to .wrong
    movs    r0, #1            ; return 1
    pop     {r4, pc}
.wrong:
    movs    r0, #0            ; return 0
    pop     {r4, pc}
```

Read it top to bottom, tracking what each register holds. It takes a pointer to some text, measures it, and returns 1 if it's exactly four characters long, else 0. In C, `return strlen(text) == 4;`. Every function you meet will be this exercise, only longer.

## Two details that confuse people

- **Odd addresses.** A Thumb function's address, when stored as a pointer (in a vector table or a function pointer), has its lowest bit set. A function at 0x10000248 appears as 0x10000249. The bit means "this is Thumb code", not "start one byte later". Clear it before you jump to that address in a disassembler.
- **Not every byte is code.** Literal pools, strings and tables sit between functions. A disassembler that treats them as instructions produces nonsense. If a stretch of "code" makes no sense at all, it's probably data.

## Recap

- Cortex-M runs Thumb. Sixteen registers: `r0`–`r3` carry arguments and results, `sp`, `lr` and `pc` have fixed jobs, and four flags drive conditional branches.
- A reading knowledge of moves, loads, stores, compares, branches, `bl`, `push` and `pop` is enough to follow most functions.
- The calling convention tells you what a function takes and returns.
- Pointers to Thumb code are odd. Data sits between functions.
