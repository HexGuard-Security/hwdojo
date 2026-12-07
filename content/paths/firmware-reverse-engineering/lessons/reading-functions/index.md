---
title: "Reading functions"
summary: Find your way into a firmware through its strings and hardware accesses, read a function's disassembly and decompiled code together, and turn anonymous code into named, understood parts.
minutes: 17
status: draft
---
## Start from what you can recognise

An analysed firmware image is hundreds of functions called `FUN_10000248` and friends. Reading them in order is hopeless. Instead, start from things you can recognise and work outwards. There are three good starting points.

### 1. Strings

Messages the device prints are the fastest way in. Open **Window → Defined Strings** (or **Search → For Strings**) and look for anything that hints at what you're after: `Wrong PIN`, `service mode`, `password`, `unlock`.

Then follow the **cross-references** ("XREFs"): the places in code that use the string's address. In Ghidra, select the string and press **Ctrl+Shift+F** (or right-click → **References → Show References to**). Each reference is an instruction that loads the string's address, nearly always to pass it to a print function. The function containing it is where that message is printed: usually right next to the decision you care about.

### 2. Hardware registers

Firmware talks to hardware by reading and writing fixed addresses. A function that stores bytes to the UART's data register (0x40034000 on an RP2040, from its datasheet) is the device's `putc`. One that waits on a status bit, then reads the same register, is `getc`. Naming those two makes every caller readable: a function that calls `getc` in a loop until a newline is `read_line`.

### 3. The start-up path

As in the previous Lesson, follow `reset_handler` to `main`. `main` usually sets up the hardware, then enters a loop. Calls made once at the start are initialisation; calls inside the loop are the device's behaviour.

## Disassembly and decompiler together

Ghidra shows each function twice: the **listing** (the instructions) and the **decompiler** (a C-like reconstruction). Use both.

- The **decompiler** shows structure quickly: loops, conditions, calls with their arguments.
- The **listing** is the truth. The decompiler guesses types, merges variables and sometimes gets things wrong. When something looks impossible in the C view, read the instructions.

A freshly decompiled function looks like this:

```
undefined4 FUN_10000248(byte *param_1)
{
  int iVar1;
  iVar1 = FUN_100003a0(param_1);
  if (iVar1 == 4) {
    FUN_10000310(s_PIN_accepted_10000614);
    return 1;
  }
  FUN_10000310(s_Wrong_PIN_10000624);
  return 0;
}
```

After an hour of naming, the same function reads:

```
int check_pin(char *typed)
{
  if (strlen(typed) == 4) {
    puts("PIN accepted");
    return 1;
  }
  puts("Wrong PIN");
  return 0;
}
```

Nothing about the code changed: you did.

## Make it readable as you go

Each name you add makes every other function easier to read. Habits that pay off:

- **Rename** functions (**L**) as soon as you know or strongly suspect what they do: `putc`, `puts`, `uart_init`, `read_line`.
- **Retype** parameters and variables (**Ctrl+L**): a `byte *` that's really text is a `char *`; an `int` that's always 0 or 1 is a `bool`.
- **Name globals** in SRAM by what they hold: `door_state`, `attempts_left`.
- **Comment** (`;`) anything you worked out with effort, especially constants: `0x5A = XOR key for the config`.
- **Mark library code.** Small helpers such as `memcpy`, `memset`, `strlen` and `strcmp` appear in every firmware. Recognise them by shape (a loop copying bytes, a loop until a zero byte) and name them, then stop reading them.

### Recognising library functions by shape

| Shape | Probably |
| --- | --- |
| Loop loading a byte and storing it at another pointer, count from an argument | `memcpy` |
| Loop storing one value over a range | `memset` |
| Loop until a zero byte, returning the count | `strlen` |
| Loop comparing two bytes, returning their difference at the first mismatch or zero | `strcmp` / `memcmp` |
| Takes a string with `%d`, `%s`, `%x` and a variable number of arguments | A `printf` variant |
| Called with two numbers, returns a quotient (on M0/M0+) | `__aeabi_uidiv` / `__aeabi_idiv` |

### Recognising algorithms by their constants

Many algorithms use fixed constants, and searching for them (**Search → For Scalars**, or for byte sequences) names a function at once:

| Constant | Algorithm |
| --- | --- |
| `0xEDB88320` or `0x04C11DB7` | CRC-32 |
| `0x1021`, `0x8408`, `0xA001` | CRC-16 variants |
| `0x07`, a 256-byte table starting `00 07 0E 09` | CRC-8 |
| `0x811C9DC5`, `0x01000193` | FNV-1a hash (32-bit) |
| A 256-byte table starting `63 7C 77 7B F2 6B 6F C5` | AES S-box (AES encryption) |
| `0x67452301`, `0xEFCDAB89` | MD5 or SHA-1 initial state |
| `0x6A09E667`, `0x428A2F98` | SHA-256 |
| `0x9E3779B9` | TEA / XTEA |
| `0x61707865` ("expa") | ChaCha20 / Salsa20 |

Plugins such as FindCrypt (for Ghidra and IDA) search for these automatically.

### Structures

When a function uses one pointer with many fixed offsets (`[r4, #0]`, `[r4, #4]`, `[r4, #0x10]`), it's working on a **structure**. Create a structure type (**Data Type Manager → New → Structure**), add fields at those offsets, and set the pointer's type to it. The decompiler then shows `cfg->tries_left` instead of `*(int *)(param_1 + 0x10)`, everywhere that structure is used.

### Command tables

Consoles and protocol handlers often use a **table** of command names and handler pointers:

```
10001a00:  10000a74  10001b20     ; "help"   → cmd_help
10001a08:  10000a7c  10001b64     ; "status" → cmd_status
10001a10:  10000a84  10001c10     ; "factory"→ cmd_factory   (not in the help text)
```

Each entry is a pointer to a string and a pointer to a function (odd addresses in Thumb, shown here with the low bit already cleared). Find one command string, follow its reference to the table, define the table as an array of `{char *name; void (*fn)(void);}`, and every command and its handler is named at once, including the ones the help text leaves out.

## Following data, not just calls

To understand a value, follow it both ways:

- **Where does it come from?** A buffer passed to a check was filled by something: find the call that wrote it (often `read_line`) and you know it's what the user typed.
- **Where does it go?** A global set to 1 in one function is read somewhere else. **References → Show References to** on the global shows every reader and writer. That's how you connect "the check passed" to "the door opens".

## A working routine

For every new image, the same order works:

1. Vector table, reset handler, `main`.
2. Peripherals: name `putc`, `getc`, `puts`, initialisation functions.
3. Strings: follow the interesting ones to their functions.
4. Library helpers and known constants: name them and stop reading them.
5. Structures and tables: define them once, benefit everywhere.
6. The question you came with: the check, the key, the command.

Keep notes of addresses as you go; a list of "address, name, what it does, how sure I am" turns into the report later.

## Going further

- Read a function in Ghidra, then compile your guess of its C source and compare the disassembly: matching it exactly is excellent practice.
- Ghidra's **Version Tracking** carries your names into the next firmware version (see [Diffing firmware updates](lesson:advanced-firmware-reverse-engineering/diffing-firmware-updates)).

## Recap

- Start from strings, hardware registers and the start-up path, then follow cross-references outwards.
- Read the decompiler for structure and the listing for truth.
- Rename, retype, name globals and comment as you go; recognise library helpers and stop reading them.
- Follow data to where it comes from and where it goes.
- Library helpers have recognisable shapes; algorithms have recognisable constants (CRC, FNV, AES, SHA).
- Define structures and command tables once, and every use becomes readable.
