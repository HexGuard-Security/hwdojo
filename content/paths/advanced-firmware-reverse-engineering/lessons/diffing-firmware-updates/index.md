---
title: Diffing firmware updates
summary: Compare two versions of a firmware image to find what a vendor changed, from files in an embedded Linux image down to single functions with BinDiff or Ghidra's version tracking.
minutes: 14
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

## A worked example: two router releases

Release notes for 1.0.8 say "security improvements". With 1.0.7 and 1.0.8 both extracted:

```
$ diff -rq 1.0.7/squashfs-root 1.0.8/squashfs-root | grep -v "Only in"
Files 1.0.7/.../usr/sbin/httpd and 1.0.8/.../usr/sbin/httpd differ
Files 1.0.7/.../etc/version and 1.0.8/.../etc/version differ
Files 1.0.7/.../www/cgi-bin/diag.cgi and 1.0.8/.../www/cgi-bin/diag.cgi differ
```

`etc/version` is noise. `diag.cgi` and `httpd` are the leads. Loading both versions of `diag.cgi` into Ghidra and running BinDiff:

| Function | Similarity | Note |
| --- | --- | --- |
| `main` | 1.00 | Unchanged |
| `handle_ping` | 0.71 | Changed |
| `handle_traceroute` | 1.00 | Unchanged |

`handle_ping` in 1.0.8 calls a new function that rejects any character outside `0-9 a-z . -` before building `ping -c 1 %s`; 1.0.7 builds the command directly. That's a command-injection fix. And `handle_traceroute`, unchanged, builds `traceroute %s` the same way 1.0.7's `handle_ping` did: the same bug, unfixed, in the sibling. That's the finding to report to the vendor.

## Practical tips

- **Get the versions right:** compare the release just before and just after the fix, not versions far apart, which differ in too many places.
- **Normalise first:** strip build dates and version strings, or diff disassembly with addresses removed, so noise drops out.
- **Diff the configuration too:** a new firewall rule, a removed debug service or a changed default is a fix as much as code is.
- **Use the advisory's CVE or wording** to choose where to look first.

## Recap

- Comparing old and new firmware shows what a vendor fixed, and where the bug was.
- For embedded Linux images, compare the extracted file trees first, ignoring build noise.
- For binaries, BinDiff, Diaphora or Ghidra Version Tracking match functions and show what changed.
- Look for new checks, safer copies, added authentication, filtering and removed features; then look for the same bug elsewhere.
- Compare adjacent releases, normalise build noise, and diff configuration as well as code; then check the fix's siblings.
