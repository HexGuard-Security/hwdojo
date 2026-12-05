---
title: "Reading functions"
summary: Find your way into a firmware through its strings and hardware accesses, read a function's disassembly and decompiled code together, and turn anonymous code into named, understood parts.
minutes: 8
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

## Following data, not just calls

To understand a value, follow it both ways:

- **Where does it come from?** A buffer passed to a check was filled by something: find the call that wrote it (often `read_line`) and you know it's what the user typed.
- **Where does it go?** A global set to 1 in one function is read somewhere else. **References → Show References to** on the global shows every reader and writer. That's how you connect "the check passed" to "the door opens".

## Recap

- Start from strings, hardware registers and the start-up path, then follow cross-references outwards.
- Read the decompiler for structure and the listing for truth.
- Rename, retype, name globals and comment as you go; recognise library helpers and stop reading them.
- Follow data to where it comes from and where it goes.
