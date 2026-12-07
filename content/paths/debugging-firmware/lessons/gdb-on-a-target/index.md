---
title: GDB on a live target
summary: Connect GDB to OpenOCD, work with or without symbols, read registers and memory, use the few hardware breakpoints and watchpoints a Cortex-M has, follow a value through a function, change execution, and script repetitive work, with a worked session that finds where firmware compares a PIN.
minutes: 25
status: draft
---
## From dumping to debugging

A dump shows you what firmware **is**. A debugger shows you what it **does**: which function runs when you press a button, what's in the registers when it compares your input, where a decrypted key lands in RAM. With OpenOCD serving the debug port, **GDB** gives you all of that, even for firmware with no symbols and no source.

## Connecting

```text
$ openocd -f interface/cmsis-dap.cfg -c "transport select swd" -f target/rp2040.cfg
…
Info : Listening on port 3333 for gdb connections

$ gdb-multiarch            # or arm-none-eabi-gdb
(gdb) set architecture armv6-m          # Cortex-M0+; armv7e-m for M4/M7
(gdb) target extended-remote :3333
(gdb) monitor reset halt
(gdb) info registers
```

`monitor` passes any command to OpenOCD, so everything from [OpenOCD in depth](lesson:debugging-firmware/openocd-in-depth) is available inside GDB.

| Situation | What to load |
| --- | --- |
| You have an ELF with symbols | `file firmware.elf`: functions and variables by name |
| You have only a raw dump | Nothing: work with addresses; set the architecture by hand |
| You've analysed the dump in Ghidra | Export function names as a GDB script (`break *0x10000348` with comments) or as a symbol file |

## Reading state

| Command | Shows |
| --- | --- |
| `info registers` (`i r`) | r0–r12, sp, lr, pc, xPSR |
| `x/16wx 0x20000000` | 16 words of memory in hex |
| `x/32bx $sp` | 32 bytes at the stack pointer |
| `x/s 0x10004a20` | A string |
| `x/10i $pc` | The next 10 instructions, disassembled |
| `p/x $r0` | One register in hex |
| `bt` | A backtrace (rough without symbols) |
| `dump binary memory ram.bin 0x20000000 0x20042000` | Save a memory region |

On Cortex-M, function arguments arrive in **r0–r3** and the return value leaves in **r0** (the calling convention from [Reading functions](lesson:firmware-reverse-engineering/reading-functions)). That's what makes breakpoints at function entry so useful: the arguments are right there.

## Breakpoints and watchpoints

Firmware usually runs from flash, where GDB can't insert software breakpoint instructions. Every breakpoint therefore uses one of the core's **hardware breakpoint comparators**, and there are very few:

::figure[The Cortex-M debug units: the core itself, the FPB for hardware breakpoints, the DWT for watchpoints and the cycle counter, and the ITM for trace output. Breakpoints and watchpoints are scarce.]{src="./debug-units.svg" alt="A core box (halt, step, registers) connected to three debug units. FPB: hardware breakpoints, up to 4 on Cortex-M0+ and 6 on M3/M4. DWT: watchpoints and the cycle counter, up to 2 on M0+ and 4 on M3/M4. ITM and TPIU: trace output over SWO, on M3 and up. A note says firmware runs from flash, so GDB can't patch in software breakpoints there, and every breakpoint uses one of the FPB's few comparators."}

| Command | Does | Uses |
| --- | --- | --- |
| `hbreak *0x10000348` | Stop when execution reaches the address | One FPB comparator |
| `break *0x20001000` | Software breakpoint, for code running from RAM | A BKPT instruction written into RAM |
| `watch *(int *)0x20000410` | Stop when the value is written | One DWT comparator |
| `rwatch` / `awatch` | Stop on reads / on any access | One DWT comparator |
| `delete`, `disable 2` | Free comparators |  |
| `info breakpoints` | List them |  |

If GDB complains it can't set a breakpoint, you've run out of comparators: delete one. Tell GDB about the limit with `set remote hardware-breakpoint-limit 4` and `set remote hardware-watchpoint-limit 2` for an M0+.

## Controlling execution

| Command | Does |
| --- | --- |
| `continue` (`c`) | Run until a breakpoint or Ctrl-C |
| `stepi` (`si`), `nexti` (`ni`) | One instruction, into or over calls |
| `finish` | Run until the current function returns |
| `until *0x1000035c` | Run to an address |
| `set $pc = 0x10000360` | Jump: skip instructions |
| `set $r0 = 1` | Change a register: alter a return value or a comparison's input |
| `set {int}0x20000410 = 5` | Change memory |
| `monitor reset halt` | Start again |

Changing registers and memory at runtime is how you **test a hypothesis** without patching flash: "if this function returned 1, would the door open?" On a device you're authorised to test, it's the live equivalent of [patching firmware](lesson:firmware-reverse-engineering/patching-firmware), and the flash stays unchanged. The Lab [Flip a flag in RAM](lab:flip-a-flag-in-ram) is built around it.

## Worked session: where is the PIN compared?

On a door controller you own (or a Bench SWD Lab), static analysis in Ghidra found a function at `0x10000348` that's called after each keypad entry and calls a comparison routine. You want to confirm what it compares.

```text
(gdb) hbreak *0x10000348
Hardware assisted breakpoint 1 at 0x10000348
(gdb) c
Continuing.
        (enter 1234 on the keypad or the console)
Breakpoint 1, 0x10000348 in ?? ()
(gdb) i r r0 r1 r2
r0             0x20000a10       536873488
r1             0x10004b80       268454784
r2             0x4              4
(gdb) x/s 0x20000a10
0x20000a10:     "1234"
(gdb) x/4bx 0x10004b80
0x10004b80:     0x5e    0x5c    0x5f    0x5b
(gdb) finish
Run till exit from #0  0x10000348 in ?? ()
0x100003a2 in ?? ()
(gdb) p $r0
$1 = 0
```

Reading it: the function takes the entered PIN (`r0`, in RAM), a 4-byte value from flash (`r1`) and a length (`r2`), and returns 0: no match. The flash bytes aren't ASCII digits, so the stored PIN is encoded; [Reverse a PIN check](lab:reverse-the-pin) is a Lab built around exactly this. You've confirmed the function's role and found the stored secret's address in two minutes, without patching anything.

## Scripting GDB

GDB commands can run automatically at a breakpoint, and GDB embeds Python:

```text
(gdb) hbreak *0x10000348
(gdb) commands 1
> silent
> printf "pin=%s stored=%02x%02x%02x%02x\n", $r0, *(char*)$r1, *(char*)($r1+1), *(char*)($r1+2), *(char*)($r1+3)
> continue
> end
```

For larger jobs, a Python script with `gdb.execute()` and `gdb.selected_inferior().read_memory()` can log every call to a function, dump buffers each time a decryption routine returns, or walk a linked list in RAM.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| `break` on a flash address | GDB fails, or tries to write flash | Use `hbreak` |
| Forgetting the architecture with a raw dump | Garbage disassembly | `set architecture armv6-m` or `armv7e-m` |
| Too many breakpoints | "Cannot insert breakpoint" | Delete some; set the limits |
| Leaving the core halted at a breakpoint for a long time | Watchdog resets, lost connections | Disable the watchdog through a register, or move quickly |
| Changing memory on a device you need to keep intact | Unintended state | Know what you're writing; prefer registers and RAM |

## Going further

- **The GDB manual**: "Breakpoints", "Examining Data", "Extending GDB with Python".
- **ARMv7-M and ARMv6-M Architecture Reference Manuals**: the debug chapters (FPB, DWT).
- **The Hardware Hacking Handbook**, on live debugging during assessments.
- Practise on the Bench: [Dump a chip over SWD](lab:swd-dump) and [Patch a check over SWD](lab:swd-patch).

## Recap

- Connect GDB to OpenOCD with `target extended-remote :3333`; `monitor` passes commands to OpenOCD; set the architecture when you have no ELF.
- Read registers with `info registers` and memory with `x`; arguments are in r0–r3 and the return value in r0.
- Code in flash needs hardware breakpoints (`hbreak`): an M0+ has up to 4, an M4 6; watchpoints use the DWT's 2 or 4 comparators.
- `finish`, `set $pc`, `set $r0` and memory writes test hypotheses without patching flash.
- Breakpoint commands and GDB's Python API automate logging and dumping.
