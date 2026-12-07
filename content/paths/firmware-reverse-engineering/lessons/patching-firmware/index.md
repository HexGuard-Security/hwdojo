---
title: "Patching firmware"
summary: Change the fewest bytes that make a check go your way, find them in the image file, deal with checksums and signatures, and write the result back safely.
minutes: 17
status: draft
---
## When you can't find the answer

Sometimes the expected value can't be recovered: it's a good hash, it's derived from a per-device secret, or the check simply can never pass. You don't need the answer if you can change the question. **Patching** edits the firmware so the check takes the path you want, then puts the edited image back on the device.

The rule is to **change as few bytes as possible**. Every byte you touch is a byte that can break something else.

## The usual patches

### Invert the branch

The check ends in a conditional branch. Flip its condition and the failure path becomes the success path. In Thumb, the short conditional branch is a 16-bit instruction whose top four bits are `1101`, followed by a 4-bit condition and an 8-bit offset:

| Instruction | Encoding | Bytes in memory (little-endian) |
| --- | --- | --- |
| `beq +8` | `0xD002` | `02 D0` |
| `bne +8` | `0xD102` | `02 D1` |
| `b +8` (always) | `0xE002` | `02 E0` |

Changing the condition is a **one-byte patch**: `D0` to `D1` turns "branch if equal" into "branch if not equal". The offset stays the same. The condition nibble (the low four bits of the high byte) is one of:

| Nibble | Condition | Nibble | Condition |
| --- | --- | --- | --- |
| 0 | `eq` (equal) | 8 | `hi` (unsigned higher) |
| 1 | `ne` (not equal) | 9 | `ls` (unsigned lower or same) |
| 2 | `cs` / `hs` (unsigned higher or same) | A | `ge` (signed ≥) |
| 3 | `cc` / `lo` (unsigned lower) | B | `lt` (signed <) |
| 4 | `mi` (negative) | C | `gt` (signed >) |
| 5 | `pl` (positive or zero) | D | `le` (signed ≤) |

Conditions come in opposite pairs that differ only in the lowest bit (eq/ne, hi/ls, ge/lt, gt/le), so inverting a branch is always flipping that one bit.

### Where a branch goes

The 8-bit offset counts **halfwords** (2 bytes), signed, from the branch's address **plus 4** (the processor reads ahead):

> target = branch address + 4 + 2 × offset

So `02 D1` at 0x10000240 branches to 0x10000240 + 4 + 4 = 0x10000248, and `FC D1` (offset −4) branches back to 0x10000240 + 4 − 8 = 0x1000023C: a loop. You'll rarely compute this by hand, but it explains why a branch's bytes change when you move it, and lets you check a disassembler's patch.

### Make it unconditional

If the branch should always (or never) be taken, replace it:

- **Always:** an unconditional `b` to the same target. Note the unconditional branch has a different, wider offset field, so assemble it rather than editing bits by hand.
- **Never:** replace the branch with a **NOP**, an instruction that does nothing. In Thumb that's `0xBF00`, bytes `00 BF`.

### Change the result instead

Often the check is a function that returns 0 or 1, and the caller tests that. Patching the function's end so it always returns 1 (`movs r0, #1` is `0x2001`, bytes `01 20`) fixes every caller at once, rather than one branch.

### A patching cheat sheet

| Goal | Thumb instruction | Bytes |
| --- | --- | --- |
| Do nothing | `nop` | `00 BF` |
| Return immediately | `bx lr` | `70 47` |
| Return 0 | `movs r0, #0` then `bx lr` | `00 20 70 47` |
| Return 1 | `movs r0, #1` then `bx lr` | `01 20 70 47` |
| Stop here forever (useful when testing) | `b .` | `FE E7` |
| Invert a short conditional branch | flip the low bit of the high byte | `D0` ↔ `D1`, `D8` ↔ `D9`… |

Calls (`bl`) are 32-bit instructions in two halfwords; replacing one with two NOPs (`00 BF 00 BF`) removes a call entirely, for example to skip a function that would lock the device after failed attempts.

### Patch data, not code

Sometimes the cleanest patch isn't an instruction at all: a constant the check compares against, a flag in a settings table, a stored hash replaced with the hash of a value you know. Data patches are often smaller and easier to reason about than code patches.

### Let the tool do it

Ghidra can patch an instruction in place: right-click it → **Patch Instruction**, type the new instruction, and it assembles the bytes. **File → Export Program** with the **Raw Bytes** format writes the patched image back out as a flat file, the same shape as your dump.

## From an address to a file offset

The disassembler shows addresses; your dump file has offsets. For a raw image they differ by the base address:

> **file offset = address − base address**

An instruction at 0x1000027A in an image based at 0x10000000 is at offset 0x27A in the file. If you edit bytes with a hex editor rather than the disassembler, do this sum, then **check** the bytes at that offset are the ones the disassembler showed before you change them.

### Linux programs

For an ELF program from an embedded Linux filesystem, the address-to-offset sum uses the program's segments instead of one base: `readelf -l program` lists each loadable segment's virtual address and file offset, and

> file offset = address − segment's virtual address + segment's file offset

Ghidra handles this for you when it exports. After patching a program inside a filesystem, the filesystem has to be rebuilt and written back, as in [Filesystems and extraction](lesson:firmware-analysis/filesystems-and-extraction).

## A worked example

The keypad from the previous Lesson calls `check_code`, then:

```
10000312:  bl      check_code
10000316:  cmp     r0, #0
10000318:  beq     0x1000032c        ; 08 D0   → print "Bad code"
1000031a:  ...                       ; success path: print "Code OK", open
```

`beq` jumps to the failure message when `check_code` returned 0. Two minimal patches:

- **Never take the failure branch:** replace `08 D0` at offset 0x318 with `00 BF`. Any code now succeeds.
- **Make `check_code` always succeed:** at its first instruction, write `01 20 70 47` (`movs r0, #1; bx lr`). Every caller benefits.

In a script, with the image based at 0x10000000:

```python
img = bytearray(open("fw.bin", "rb").read())
off = 0x10000318 - 0x10000000
assert img[off:off + 2] == bytes.fromhex("08d0")   # check before changing
img[off:off + 2] = bytes.fromhex("00bf")
open("fw-patched.bin", "wb").write(img)
```

The `assert` is the important line: it proves you're patching the instruction you think you are.

### Test before you write

Before writing to a real device, run the patched image where a mistake costs nothing: on the Bench for the Lab boards, or in an emulator ([Emulating firmware](lesson:advanced-firmware-reverse-engineering/emulating-firmware)) for your own. A patch that crashes in the emulator would have crashed on the device.

## Checksums and signatures

Devices don't always run whatever is in flash. Before you write a patched image back, find out what checks it:

- **A checksum or CRC** over the image or one part of it. Patch the code and the check fails, so the device refuses to boot or falls back to a recovery mode. Find where the checksum is stored and how it's computed (it's code too, and you can read it), then recompute it for your patched image. On an RP2040, the boot ROM checks a CRC over **boot2** only, the first 256 bytes, so patches after that don't need it.
- **A digital signature**: secure boot, verified by a key in the chip or the bootloader. You can't produce a valid signature without the private key. Patching then means finding a way around verification itself, which is a subject of its own.
- **Anti-tamper checks in the application**: a hash of its own code at start-up. Read the code that runs at boot for loops over flash.

## Writing it back

How you write the image back depends on how you got it:

- **Over SWD or JTAG**, with the debug probe's flash commands (OpenOCD's `flash write_image`). Halt the processor first, and erase before writing: flash bits only change from 1 to 0 when programmed.
- **With an SPI flash programmer**, writing the whole patched image to the chip (`flashrom -w`).
- **Through the vendor's own update mechanism**, if it doesn't check signatures.

Whatever the route:

1. **Keep the original dump** safe, and its hash noted. It's your way back.
2. **Write, then read back and compare** with your patched file.
3. **Reset and watch** the console or the device's behaviour.

## Legal and ethical ground

Patching your own device's firmware is generally lawful for research and repair in many places, but laws on circumventing protection measures vary. Read [Legal and ethical ground rules](lesson:getting-started/legal-and-ethics) again, and never distribute patches that defeat protections on products you don't own the rights to.

## Try it on the Bench

[Patch a door lock's PIN check](lab:patch-the-check) gives you a door lock whose PIN can't be worked out at all. Find the branch that decides, NOP it in the Dump viewer, write the firmware back with flash write_image, and open the door with any PIN.

## Going further

- Assemble small patches with `arm-none-eabi-as` (or an online Thumb assembler) and compare with the bytes your disassembler produces.
- Keep a patch log: address, original bytes, new bytes, why. It makes a patch reproducible and reversible.

## Recap

- Patch as few bytes as possible: invert a branch (a one-byte change in Thumb), make it unconditional, NOP it, or make the check function always return success.
- File offset = address − base. Check the bytes before you change them.
- Find out what verifies the image: a CRC can be recomputed, a signature can't.
- Keep the original, write back with the same route you read it, read back and compare, then reset.
- Branch targets are address + 4 + 2 × offset; opposite conditions differ in one bit.
- Assert the original bytes before patching, prefer small data patches, and test in an emulator first.
