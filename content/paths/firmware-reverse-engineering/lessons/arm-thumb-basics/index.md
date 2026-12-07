---
title: "ARM Thumb for hardware hackers"
summary: The registers, instructions and calling convention you need to follow a Cortex-M function in a disassembler, without learning the whole instruction set.
minutes: 18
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

Each conditional branch tests the flags left by the last `cmp` (or flag-setting instruction). After `cmp a, b`:

| Branch | Taken when | Flags | Signed? |
| --- | --- | --- | --- |
| `beq` | a == b | Z = 1 | Either |
| `bne` | a != b | Z = 0 | Either |
| `bhi` | a > b | C = 1 and Z = 0 | Unsigned |
| `bcs` / `bhs` | a >= b | C = 1 | Unsigned |
| `bcc` / `blo` | a < b | C = 0 | Unsigned |
| `bls` | a <= b | C = 0 or Z = 1 | Unsigned |
| `bgt` | a > b | Z = 0 and N = V | Signed |
| `bge` | a >= b | N = V | Signed |
| `blt` | a < b | N ≠ V | Signed |
| `ble` | a <= b | Z = 1 or N ≠ V | Signed |
| `bmi` / `bpl` | result negative / positive or zero | N | Signed |

The signed or unsigned choice tells you how the source code declared the variable: a length compared with `bhi` was unsigned; one compared with `bgt` was signed. That difference is behind many bounds-check bugs.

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

## The stack and local variables

A function that needs more than registers makes room on the **stack**, which grows downward:

```
    push    {r4, r5, lr}      ; save registers: sp goes down by 12
    sub     sp, #24           ; room for 24 bytes of local variables
    add     r0, sp, #8        ; r0 = address of a local buffer at sp+8
    ...
    add     sp, #24           ; release the locals
    pop     {r4, r5, pc}      ; restore and return
```

So `[sp, #8]` is a local variable, and `add r0, sp, #8` passes its address to a function, typically a buffer to be filled. When a function copies more bytes into a local buffer than it reserved, it overwrites what's above it on the stack, including the saved `lr`: the shape of a stack buffer overflow.

## Reading a loop

Loops are a compare and a branch backwards. This one decodes eight bytes in place:

```
decode:                       ; r0 = buffer
    movs    r2, #0            ; i = 0
.loop:
    ldrb    r3, [r0, r2]      ; r3 = buf[i]
    eors    r3, r1            ; r3 ^= key   (r1 holds the key)
    strb    r3, [r0, r2]      ; buf[i] = r3
    adds    r1, #0x13         ; key += 0x13
    adds    r2, #1            ; i++
    cmp     r2, #8
    bne     .loop             ; repeat while i != 8
    bx      lr
```

In C: `for (i = 0; i < 8; i++) { buf[i] ^= key; key += 0x13; }`. The pattern of a load, an operation and a store with a counter is one you'll see constantly: copying, checksums, decoding.

## Compiler idioms

Compilers produce a few patterns that look strange until you know them:

| You see | It means |
| --- | --- |
| `lsls r0, r0, #24` then `bpl` or `bmi` | Testing a single bit (bit 7 here) by shifting it into the sign position |
| `uxtb r0, r0` | Treat r0 as an unsigned byte (a `uint8_t`) |
| `muls` by a large odd constant, then a shift | Division by a constant, done by multiplication |
| `bl __aeabi_uidiv` or `__aeabi_idiv` | Division on cores without a divide instruction (Cortex-M0 and M0+) |
| `it eq` / `ite ne` before instructions (Cortex-M3 and up) | The following one to four instructions run only if the condition holds |
| `cbz r0, label` / `cbnz` | Compare with zero and branch, in one instruction (M3 and up) |
| `tbb` / `tbh` with a table after it | A `switch` statement: the table holds branch offsets |
| `ldr r3, =0x40034000` then loads and stores at offsets from r3 | Accessing a peripheral's registers (see [Peripherals and memory maps](lesson:advanced-firmware-reverse-engineering/peripherals-and-memory-maps)) |

## Which Cortex-M?

| Core | Found in | Instruction set |
| --- | --- | --- |
| Cortex-M0, M0+ | RP2040, STM32F0/L0/G0, nRF51, many low-cost parts | Thumb subset: mostly 16-bit; no divide, no `it`, no `cbz` |
| Cortex-M3 | STM32F1/F2/L1, older parts | Full Thumb-2: 16- and 32-bit instructions, divide, `it` |
| Cortex-M4, M7 | STM32F4/F7/L4/H7, nRF52 | Thumb-2 plus DSP instructions; optional floating point |
| Cortex-M33, M23 | nRF53, STM32L5/U5, RP2350 | Thumb-2 (M33) or subset (M23), with TrustZone security extensions |

Telling Ghidra the right variant (Cortex in its language list, little-endian) keeps the disassembly clean.

## Other architectures you'll meet

The same reading skills carry over. To recognise what you're looking at:

| Architecture | Where | Recognise it by |
| --- | --- | --- |
| MIPS (32-bit) | Older routers, cameras | Fixed 4-byte instructions; `jal`, `lw`, `sw`, `$a0`–`$a3` argument registers; a delay slot after every branch |
| ARM (32-bit, A-profile) | Linux-based routers, cameras, set-top boxes | 4-byte ARM instructions mixed with Thumb; `r0`–`r3` arguments as here |
| AArch64 | Newer SoCs, phones | Registers `x0`–`x30` and `w0`–`w30`; `bl`, `ret`, `stp x29, x30` at function start |
| Xtensa | ESP32, ESP8266 | Unusual register windows (`a0`–`a15`), `call8`, `entry`, `retw` |
| RISC-V | ESP32-C3/C6, newer microcontrollers | `a0`–`a7` arguments, `ra` return address, `jal`, `addi`, `lw`, `sw` |
| AVR | Arduino-class 8-bit microcontrollers | 8-bit registers `r0`–`r31`, 16-bit instructions, Harvard memory |

## Two details that confuse people

- **Odd addresses.** A Thumb function's address, when stored as a pointer (in a vector table or a function pointer), has its lowest bit set. A function at 0x10000248 appears as 0x10000249. The bit means "this is Thumb code", not "start one byte later". Clear it before you jump to that address in a disassembler.
- **Not every byte is code.** Literal pools, strings and tables sit between functions. A disassembler that treats them as instructions produces nonsense. If a stretch of "code" makes no sense at all, it's probably data.

## Going further

- Compile a few small C functions for Cortex-M with `arm-none-eabi-gcc -Os -S` and read the output next to the source: the fastest way to learn the idioms.
- Keep Arm's Thumb instruction quick reference card open while you read.

## Recap

- Cortex-M runs Thumb. Sixteen registers: `r0`–`r3` carry arguments and results, `sp`, `lr` and `pc` have fixed jobs, and four flags drive conditional branches.
- A reading knowledge of moves, loads, stores, compares, branches, `bl`, `push` and `pop` is enough to follow most functions.
- The calling convention tells you what a function takes and returns.
- Pointers to Thumb code are odd. Data sits between functions.
- Conditional branches read the flags; signed and unsigned versions reveal how variables were declared.
- Locals live at offsets from `sp`; loops are a counter, a compare and a branch back; compiler idioms such as bit tests and `__aeabi_idiv` become familiar fast.
