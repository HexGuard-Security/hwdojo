---
title: "Finding and understanding a check"
summary: The shapes a password, PIN or licence check takes in compiled firmware, how to work backwards from the failure message to the decision, and how to recover the expected value when it's hidden.
minutes: 9
status: draft
---
## Every check is a decision

A PIN prompt, a service-mode switch, a licence key, a "factory only" command: underneath, each is the same thing. Some input is compared with something expected, and a **branch** sends the processor one way on success and another on failure. Finding a check means finding that branch. Understanding it means knowing exactly what makes it go the success way.

## Work backwards from the outcome

Don't look for the check. Look for its result:

1. **Find the outcome you can see**: a message such as `Wrong PIN` or `Service mode`, a relay being switched, an LED changing.
2. **Go to the code that produces it** through the string's cross-references, or the hardware register for the relay.
3. **Walk up** to the condition that decides whether that code runs. In the decompiler it's an `if`; in the listing, a `cmp` (or a call whose result is tested) followed by a conditional branch.
4. **Identify the inputs** to that condition: what the user typed, a value read from flash or an EEPROM, a counter.

At that point you're looking at the check itself.

## The shapes checks take

Compiled checks fall into a few families. Recognising them saves most of the work.

**Direct comparison.** The expected value is a constant, compared with what was typed:

```
if (strcmp(typed, "4826") == 0) unlock();
```

The answer is sitting in the image as a string: you'd likely have found it with `strings` already.

**Byte-by-byte loop.** The same thing written out: a loop over the input, comparing each byte with a table, giving up at the first difference:

```
for (i = 0; i < 4; i++)
  if (typed[i] != expected[i]) return 0;
return 1;
```

Find `expected` and you have the answer.

**Obfuscated constant.** The expected value isn't stored as is. It's computed, or stored transformed, so it doesn't show up in `strings`:

```
for (i = 0; i < 4; i++)
  if ((typed[i] ^ 0x5a) != table[i]) return 0;
```

Here `table` holds each expected byte XOR 0x5A. To recover the answer, **undo the transformation**: `expected[i] = table[i] ^ 0x5a`. XOR is its own inverse; an addition is undone by a subtraction, a rotation by the opposite rotation.

**Arithmetic on the whole input.** The input is turned into a number and checked against a target: a PIN parsed to an integer, multiplied and offset, then compared. Work out the arithmetic, then solve it for the input. When the input space is small (four digits is only 10,000 options), it's often quicker to **brute-force** it: copy the logic into a few lines of Python and try every value.

**A hash.** The input is hashed and compared with a stored hash. You can't reverse a good hash. Instead you either find the input elsewhere, try likely inputs, or skip the check entirely by patching it, which is the next Lesson.

## Reading the decision precisely

Small details decide whether your answer works:

- **Signed or unsigned.** `bgt` is signed, `bhi` unsigned. A value that looks like a large positive number may be negative to the code.
- **Length checks first.** Many checks test the length before the contents; get it wrong and the contents never matter.
- **Off-by-one loops.** A loop that runs to `i <= 4` checks five bytes, not four.
- **Where the input stops.** A newline or a zero byte ends the input; the code may or may not include it in the comparison.
- **Attempts and lockouts.** A counter decremented on each failure, and a branch that stops accepting input at zero. Note it, so testing your answer on the device doesn't lock you out.

## Check your answer before using it

Before you type a recovered PIN into a real device:

- **Re-derive it** from the instructions, not just the decompiler, if anything looked ambiguous.
- **Simulate the check**: a few lines of Python reproducing the loop, fed your answer, should take the success path.
- Remember the lockout counter.

## Try it on the Bench

[Reverse a door lock's PIN](lab:reverse-the-pin) gives you a door lock that asks for a six-digit PIN and locks you out after five wrong tries. Dump its firmware over SWD, find the check in your disassembler, undo what hides the PIN, and open the door.

## Recap

- A check is a branch: find the visible outcome, follow it back to the condition, identify its inputs.
- Common shapes are direct comparisons, byte loops, obfuscated constants, arithmetic on the input, and hashes.
- Undo a reversible transformation, brute-force a small input space, or plan to patch around a hash.
- Mind signedness, length checks, loop bounds, input terminators and lockouts, and simulate before you try it for real.
