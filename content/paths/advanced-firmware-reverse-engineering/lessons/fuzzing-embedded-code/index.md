---
title: Fuzzing embedded code
summary: Find bugs by feeding generated inputs to firmware parsers, with a harness around one function, coverage-guided fuzzers, and ways to spot crashes on chips that don't crash loudly.
minutes: 15
status: draft
---
## Letting the computer try inputs

**Fuzzing** runs a program over and over with generated inputs and watches for crashes. Modern **coverage-guided** fuzzers such as AFL++ and libFuzzer keep inputs that reach new code and mutate those further, so they work their way deep into parsers that random data would never get past.

On firmware the targets are the parsers of attacker-controlled data: radio packets, BLE writes, network requests, USB descriptors, update headers, configuration files.

## Pick the target

Fuzz a function, not a device. Find (using the [previous Lessons](lesson:advanced-firmware-reverse-engineering/rtos-firmware)) the function that takes a buffer and a length straight from the input path, such as `parse_packet(buf, len)`. That's your target.

## Three ways to run it

1. **Recompile it.** If you have source (open-source stacks, or code you've lifted out), build the parser for your PC with sanitizers (AddressSanitizer catches out-of-bounds reads and writes that wouldn't crash on their own) and fuzz it natively. Fastest by far.
2. **Emulate it.** No source: run the firmware's own function in an emulator, as in [Emulating firmware](lesson:advanced-firmware-reverse-engineering/emulating-firmware). AFL++ has Unicorn and QEMU modes, and rehosting frameworks such as Fuzzware fuzz whole microcontroller images, treating peripheral reads as fuzzer input.
3. **On the device.** Send inputs over the real interface and watch for resets. Slow (tens of inputs a second rather than thousands), but needs no emulation and catches bugs in real hardware behaviour.

## The harness

A **harness** is the glue: it takes the fuzzer's bytes, puts them where the target expects input (a buffer in emulated RAM, a packet on the wire), calls the target, and reports how it ended. Most of the work is here, and most of the bugs in fuzzing setups are too: a harness that rejects every input early will run fast and find nothing. Check coverage to confirm the fuzzer reaches the code you care about.

## Silent crashes

A PC program that writes out of bounds usually crashes. A microcontroller often doesn't: there's no memory protection, so the write lands in other data and execution carries on. To catch those:

- Use **sanitizers** when recompiling.
- In emulation, mark regions as **forbidden** (between stack and heap, past the end of buffers) and stop on any access.
- Watch for **HardFault** and the watchdog reset on real hardware.
- Treat hangs and resets as findings worth triaging.

## Triage

A crash is a lead, not a finding. Minimise the input, find the exact faulting instruction, work out what the attacker controls (length? contents? address?), and confirm it on the real device before reporting it.

## A worked example: a recompiled parser

An open-source protocol stack used in a device parses incoming packets in `parse_frame(const uint8_t *buf, size_t len)`. A libFuzzer harness:

```c
#include <stdint.h>
#include <stddef.h>
int parse_frame(const uint8_t *buf, size_t len);

int LLVMFuzzerTestOneInput(const uint8_t *data, size_t size) {
    parse_frame(data, size);   // the fuzzer calls this millions of times
    return 0;
}
```

```
$ clang -g -O1 -fsanitize=fuzzer,address harness.c parser.c -o fuzz_parser
$ mkdir corpus && cp captured_frames/*.bin corpus/       # real frames as seeds
$ ./fuzz_parser corpus/
...
==4127==ERROR: AddressSanitizer: heap-buffer-overflow READ of size 2
    #0 parse_options parser.c:212
```

Seeding with real captured frames gets past the first checks immediately. AddressSanitizer stops at the first out-of-bounds read, with the exact line: `parse_options` trusts a length field. The crashing input is saved to a file, ready for triage and a report.

## Choosing an approach

| Situation | Approach | Speed |
| --- | --- | --- |
| Source available (open-source stacks, your own code) | Recompile with libFuzzer or AFL++ and sanitizers | Very fast |
| Binary only, function isolable | AFL++ in Unicorn mode around the function | Fast |
| Binary only, whole microcontroller image | Rehosting fuzzers (Fuzzware and similar) | Medium |
| Linux program from firmware | AFL++ QEMU mode, or recompile if source is in the vendor's GPL release | Medium to fast |
| Nothing else works | Over the real interface, watching for resets | Slow |

## Seeds and dictionaries

A fuzzer gets much further with:

- **Seeds:** valid inputs to start from, such as captured packets, sample files or messages from the companion app.
- **Dictionaries:** the protocol's keywords, magic values and command bytes (`AT+`, `{"cmd":`, header magic numbers), which the fuzzer splices into inputs.

## Recap

- Coverage-guided fuzzers mutate inputs that reach new code; aim them at parsers of attacker-controlled data.
- Fuzz a function, not a device: recompile with sanitizers, emulate it, or as a last resort fuzz over the real interface.
- The harness feeds inputs to the target; check coverage so you know it's reaching deep.
- Microcontrollers corrupt memory silently, so add detection; then triage crashes and confirm on hardware.
- Recompiling with sanitizers is fastest; Unicorn and rehosting fuzzers handle binaries; seeds and dictionaries get fuzzers past the first checks.
