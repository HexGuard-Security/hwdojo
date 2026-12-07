---
title: Tracing, logs and fault analysis
summary: Get output from firmware without a UART through semihosting, SWO and ITM, and SEGGER RTT; time code with the DWT cycle counter; and read a crash from the stacked exception frame and the fault status registers, plus what each of these left enabled in production tells an assessor.
minutes: 20
status: draft
---
## Output without a serial port

Developers need to see what their firmware is doing, and not every board has a free UART. Cortex-M chips offer several ways to get output through the debug connection itself. They matter to you twice: as tools when you're debugging, and as findings when a production device has left them on, quietly logging to anyone with a probe.

| Mechanism | How it works | Needs | Typical output |
| --- | --- | --- | --- |
| **Semihosting** | Firmware executes `BKPT 0xAB`; the debugger handles the request (print, open a file) on the host | A connected debugger; very slow | `printf` from test builds |
| **SWO with ITM** | Firmware writes to ITM stimulus ports; the TPIU sends them out on the SWO pin as a serial stream | Cortex-M3 or later, the SWO pin wired to the probe | Logs, trace packets, PC samples |
| **SEGGER RTT** | Firmware writes to ring buffers in RAM; the probe reads them in the background | Any Cortex-M and any probe that can read RAM | Logs, both directions |

### Semihosting

Semihosting is simple and slow: each call halts the core while the debugger services it. It has a side effect worth knowing: **a semihosting call with no debugger attached causes a HardFault** (or a hang). Production firmware that still contains semihosting calls may crash or stall when run standalone, which shows up as strange "only works with the debugger attached" behaviour. Enable it in OpenOCD with `arm semihosting enable`.

### SWO and ITM

The **ITM** (Instrumentation Trace Macrocell) has 32 stimulus ports; firmware writes a byte to one and it appears on the **SWO** pin, encoded as UART-like (NRZ) or Manchester. OpenOCD can configure the trace port and pass the stream to a file or a TCP port (the exact commands vary by version: `tpiu config` in older releases, `itm` and `tpiu create` in newer ones). The data rate is set by the core clock and a prescaler, so you need the core frequency right.

An SWO pin on a debug header (often labelled SWO or TRACESWO, next to SWDIO and SWCLK) is a hint that the firmware may emit trace output.

### SEGGER RTT

RTT is a convention, not hardware: firmware keeps a **control block** in RAM, starting with the text `SEGGER RTT`, which points to up-buffers (target to host) and down-buffers (host to target). The probe finds the control block and reads the buffers while the core runs.

```text
> rtt setup 0x20000000 0x42000 "SEGGER RTT"
> rtt start
rtt: Searching for control block 'SEGGER RTT'
rtt: Control block found at 0x20000a3c
> rtt server start 9090 0
```

Then `nc localhost 9090` shows channel 0's output. Because the control block is just text in RAM, **you can search a RAM dump for `SEGGER RTT`** to tell whether a production firmware still has RTT logging compiled in.

## Timing with the DWT cycle counter

The DWT has a free-running **cycle counter**, `CYCCNT` at `0xE0001004` (Cortex-M3 and later), enabled by setting TRCENA (bit 24) in `DEMCR` at `0xE000EDFC` and bit 0 of `DWT_CTRL` at `0xE0001000`. From GDB:

```text
(gdb) set *(unsigned *)0xE000EDFC |= 0x01000000
(gdb) set *(unsigned *)0xE0001000 |= 1
(gdb) hbreak *0x10000348
(gdb) c
(gdb) set $t0 = *(unsigned *)0xE0001004
(gdb) finish
(gdb) p *(unsigned *)0xE0001004 - $t0
$1 = 412
```

That's the number of cycles a function took. Measuring a comparison with inputs that match one, two and three leading characters is how you'd check whether it leaks timing, the starting point of the timing side channels in [Side channels and faults](lesson:embedded-security/side-channels-and-faults).

## Reading a crash

When a Cortex-M faults, it pushes an **exception frame** onto the stack and runs the fault handler. A debugger halted in that handler can work out exactly what went wrong.

::figure[The eight words a Cortex-M pushes on an exception, with the faulting pc, and the fault status and address registers in the system control block.]{src="./fault-frame.svg" alt="A stack frame from SP + 0x00 upward: r0, r1, r2, r3, r12, lr before the fault, pc (the faulting instruction, highlighted) and xPSR. Beside it, system control block registers: CFSR at 0xE000ED28 (which fault: memory, bus or usage), HFSR at 0xE000ED2C (escalated to HardFault?), MMFAR at 0xE000ED34 (bad address for a memory fault) and BFAR at 0xE000ED38 (bad address for a bus fault). A note says lr in the handler holds EXC_RETURN: 0xFFFFFFF9 for a frame on MSP and 0xFFFFFFFD for PSP, and Cortex-M0+ has no CFSR, so use the frame."}

1. Look at `lr` in the handler: `0xFFFFFFF9` means the frame is on the main stack (MSP), `0xFFFFFFFD` on the process stack (PSP).
2. Read the frame: `x/8wx $sp` (or `$psp`). The seventh word is the **pc** of the faulting instruction.
3. On Cortex-M3 and later, read the status registers:

| Register | Bits worth knowing |
| --- | --- |
| **CFSR** `0xE000ED28` | Memory faults (byte 0): IACCVIOL, DACCVIOL, MMARVALID. Bus faults (byte 1): IBUSERR, PRECISERR, IMPRECISERR, BFARVALID. Usage faults (upper half): UNDEFINSTR, INVSTATE, INVPC, NOCP, UNALIGNED, DIVBYZERO |
| **HFSR** `0xE000ED2C` | FORCED (bit 30): a configurable fault escalated to HardFault |
| **MMFAR** `0xE000ED34` | The address that caused a memory fault, if MMARVALID |
| **BFAR** `0xE000ED38` | The address that caused a bus fault, if BFARVALID |

**INVSTATE** is the classic sign of a jump to an address with the Thumb bit clear, which is what happens when a corrupted function pointer or return address is used. That's why fault analysis matters for security work: when your fuzzing ([Fuzzing embedded code](lesson:advanced-firmware-reverse-engineering/fuzzing-embedded-code)) or malformed input crashes a device, the fault frame tells you whether you've merely crashed it or controlled where it jumped.

## Findings in production firmware

| Left enabled | What it means |
| --- | --- |
| RTT control block present and logging | Anyone with debug access reads runtime logs, possibly including secrets |
| ITM output on SWO | The same, on a dedicated pin |
| Semihosting calls | Debug builds shipped; possible crashes without a debugger |
| Verbose fault handlers that print the frame on a UART | Useful to developers; also helps attackers turn crashes into exploits |

Each is a sign of a debug build in production, and a reason to check whether other debug features (unlocked debug ports, test commands) shipped too.

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Wrong core clock for SWO | Garbled trace output | Find the real clock frequency |
| Searching for RTT outside RAM | Control block not found | Search the whole SRAM range |
| Reading CFSR on a Cortex-M0+ | It doesn't exist | Use the stacked frame |
| Taking pc from the wrong stack | Analysing the wrong code | Check EXC_RETURN in lr |

## Going further

- **ARMv7-M Architecture Reference Manual**: exception entry, fault status registers, DWT and ITM.
- **SEGGER's RTT documentation** and **OpenOCD's RTT commands**.
- **Memfault's "How to debug a HardFault on an ARM Cortex-M"** is an excellent practical guide.

## Recap

- Semihosting, SWO with ITM, and RTT give output through the debug connection; RTT works on any Cortex-M by reading RAM buffers found by the text `SEGGER RTT`.
- The DWT cycle counter at 0xE0001004 times code precisely, which is how timing leaks are measured.
- A fault pushes r0–r3, r12, lr, pc and xPSR; EXC_RETURN in lr says which stack; CFSR, HFSR, MMFAR and BFAR say what and where.
- INVSTATE and bad pc values show whether a crash came from a corrupted pointer.
- RTT, ITM, semihosting and verbose fault output in production are debug-build findings.
