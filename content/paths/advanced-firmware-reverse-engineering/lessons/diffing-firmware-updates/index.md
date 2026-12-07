---
title: Diffing firmware updates
summary: Compare two versions of a firmware image to find what a vendor changed, from files in an embedded Linux image down to single functions with BinDiff or Ghidra's version tracking.
minutes: 9
status: draft
---
## The update tells you what was wrong

When a vendor fixes a vulnerability, the advisory often says little: "improved security of the web interface". The fix itself is in the update. Comparing the old and new firmware shows exactly what changed, which tells you where the bug was and how it worked. This is **patch diffing**.

It's also how you check a vendor's claim: did the fix cover every path to the bug, or only the one in the report?

## Start wide: files

For embedded Linux firmware, extract both images (see [Filesystems and extraction](lesson:firmware-analysis/filesystems-and-extraction)) and compare the trees:

- Which files were added, removed or changed? A recursive `diff -rq` or a hash list of both trees answers that.
- Ignore what changes every build (timestamps, version strings, build IDs) and focus on the rest.
- A changed web script or config file is easy to read directly. A changed binary needs the next step.

## Then narrow: functions

For a changed binary, or for a microcontroller image that's one big binary, compare at the function level:

- **BinDiff** (free) and **Diaphora** (open source) take two disassembled programs and match their functions, reporting which are identical, which changed and how much.
- **Ghidra's Version Tracking** does the same inside Ghidra and can carry your names and comments from the old version across to the new one, which saves redoing work after every update.

Sort the changed functions by how much they changed, skip the ones that changed because the compiler laid things out differently, and read the rest side by side.

## What fixes look like

- **A new bounds check**: a compare and a branch before a copy, where the old version copied blindly.
- **A different copy function**: `strcpy` replaced by a length-limited version.
- **A new authentication call** at the top of a handler.
- **Input filtering** added before a value reaches a shell command.
- **Removed features**: a debug command or service gone entirely.

Once you understand the fix, go back to the old version and confirm the bug, then look for siblings: the same mistake in other handlers the vendor didn't touch.

## Try it on the Bench

[Find what the update fixed](lab:find-the-fix): a door lock keeps its old firmware in a second slot. Dump both versions, compare the function the release note hints at, then roll the lock back and use the bug the update fixed.

## Recap

- Comparing old and new firmware shows what a vendor fixed, and where the bug was.
- For embedded Linux images, compare the extracted file trees first, ignoring build noise.
- For binaries, BinDiff, Diaphora or Ghidra Version Tracking match functions and show what changed.
- Look for new checks, safer copies, added authentication, filtering and removed features; then look for the same bug elsewhere.
