---
title: Encrypted and signed images
summary: Tell signing from encryption, recognise an encrypted or signed image from its entropy and structure, find where the device decrypts and verifies, and the legitimate routes researchers use to analyse protected firmware on devices they own.
minutes: 15
status: draft
---
## Two different protections

Vendors protect firmware images in two ways, and people often confuse them:

|  | Signing | Encryption |
| --- | --- | --- |
| Purpose | Proves **who made** the image and that it wasn't changed | Hides **what's in** the image |
| What you can still do | Read and analyse everything | Nothing, until it's decrypted |
| What it stops | The device installing a modified or third-party image (if it checks) | Analysing the image from the file alone |
| Keys on the device | Only a **public** key, which can't create signatures | The **decryption key** (or a way to get it), which the device must have |
| Typical form | A signature block (often 256 or 512 bytes) at the start or end | High-entropy data with a small header |

Many products use both. Others use neither, but compress the image so it looks unreadable at first glance. This Lesson is about telling which you have, and what that means for your analysis.

## Recognising an encrypted image

From [Inside an image](lesson:firmware-analysis/inside-an-image), the tools are entropy and signatures:

- **Compressed:** high entropy, but with recognisable signatures at the start of each part (LZMA, XZ, SquashFS), and `binwalk -e` unpacks it.
- **Encrypted:** high entropy **from end to end**, no signatures inside, no readable strings beyond a short header.
- **Partly encrypted:** a readable bootloader or kernel, with only the root filesystem or one partition encrypted. Common: the parts needed to start decrypting must be readable.

Clues in the header often say how it was encrypted:

| What you see | Suggests |
| --- | --- |
| `Salted__` followed by 8 bytes at the start | Encrypted with the `openssl enc` command and a password (the 8 bytes are the salt) |
| A ZIP or 7z archive that asks for a password | Password-protected archive; the password is often in the updater program |
| A header with a model name, version and a 16-byte field before the high-entropy data | Probably a vendor format with an IV (initialisation vector) for AES |
| A size that's a multiple of 16 | A block cipher such as AES, padded to whole blocks |
| A PGP packet (`85 xx` or `99 xx` at the start, or `-----BEGIN PGP MESSAGE-----`) | GPG encryption |

## Recognising a signed image

A signed image usually has:

- **A signature block** of a fixed size matching a key size: 256 bytes for RSA-2048, 512 for RSA-4096, 64 to 72 bytes for ECDSA P-256. It's high-entropy and sits at the start or end of the image, or in a header field.
- **A certificate or key identifier** in the header, or a PEM or DER certificate appended.
- **FIT images** with `signature` nodes in their device tree (U-Boot's verified boot), readable with `dtc` once you carve out the FIT.
- **Hashes** (SHA-256 is 32 bytes) of each part, which the signature covers.

Signing doesn't stop your analysis at all: strip the header and signature, and the rest unpacks normally. What signing affects is whether the device will **run** a modified image, which matters when you want to test changes on your own device.

## Where the device does the work

A device that receives encrypted, signed updates must decrypt and verify them somewhere. Find that place and you understand the whole scheme:

| Who handles the update | Where to look |
| --- | --- |
| A Linux updater program | `/usr/sbin/` or `/bin/` in the root filesystem: names such as `upgrade`, `fwupdate`, `ota`, `sysupgrade` scripts; strings like `decrypt`, `aes`, `verify`, `Salted__` |
| The web interface's upload handler | The CGI program that handles firmware upload, and what it calls |
| The bootloader | U-Boot's environment and commands; vendor bootloader strings |
| A microcontroller's bootloader | The first few kilobytes of flash; code that reads an update area and writes the application area |

The updater's code shows the algorithm, the mode, where the IV comes from, and where the key comes from: hardcoded in the program, derived from a model string, read from a protected partition, or held in a hardware security block.

## Routes to analysing protected firmware

Researchers working on their own devices use a handful of well-known routes. In rough order of effort:

1. **Check what's actually encrypted on the device.** Often only the **update file** is encrypted, for transport, and the device stores the decrypted image in flash. A chip read ([SPI and flash chips](lesson:wired-interfaces/spi-flash)) then gives you plaintext directly.
2. **Find an older version.** Many products started without encryption. The last unencrypted version, or the first version that **introduced** encryption, ships the updater that decrypts the next one, readable in plain text.
3. **Read the updater.** With an unencrypted root filesystem (from route 1 or 2), find the decrypting program and read it in a disassembler: the key or the way it's derived is usually there.
4. **Read it from a running device.** On a device you own with console or debug access, the decrypted filesystem is mounted and readable while it runs ([Getting the image](lesson:firmware-analysis/getting-the-image), route 3).
5. **When the key is in hardware.** Some devices decrypt with a key held in a secure element, a crypto engine with fused keys, or a TrustZone service. The key then never appears in software, and analysis moves to the running device or to the hardware protections themselves (the [Embedded security](lesson:embedded-security/keys-and-storage) Path).

Two cautions. A decryption key found in one product's firmware is the vendor's secret: use it to analyse your own device's firmware, and report it if it's shared across products, rather than publishing it. And encrypted firmware is not a reason to give up on an assessment: it's a finding in itself, positive if done well, and its weaknesses (a key shared by every unit and stored in plain text in the updater) are findings too.

## What a good scheme looks like

For contrast, a well-designed device:

- **Signs** every image with a private key kept offline, and verifies the signature in the **bootloader** at every boot ([Secure boot](lesson:embedded-security/secure-boot)), not only in the updater.
- **Encrypts** if confidentiality matters, with a key protected by hardware, not a constant in a program.
- Has **rollback protection** so old, vulnerable signed images can't be installed ([Over-the-air updates](lesson:device-ecosystems/ota-updates)).
- Uses standard formats and libraries rather than a home-made cipher.

## A worked example

A smart speaker's update file:

```
$ xxd speaker_v2.4.bin | head -3
00000000: 5350 4b52 0204 0000 012a 4000 0000 0000  SPKR.....*@.....
00000010: 9c1e 44a0 7b3f 0c58 e211 0d9a 41c8 6e27  ..D.{?.X....A.n'
00000020: 3f7a ...
$ binwalk -E speaker_v2.4.bin      ← flat near 1.0 after offset 0x20
$ ls -l speaker_v2.4.bin           ← 0x12a4020 bytes: 0x20 header + 0x12a4000 (a multiple of 16)
```

A 32-byte header (`SPKR`, version 2.4, a payload size of 0x12a4000, then 16 bytes that look random), then whole 16-byte blocks of high-entropy data with no signatures: very likely AES with the IV in the header. Next steps:

1. The vendor's site still has v1.8, which `binwalk -e` unpacks normally: an unencrypted SquashFS.
2. In v1.8's filesystem, `usr/sbin/fw_upgrade` contains the strings `SPKR`, `aes-128-cbc` and `EVP_DecryptInit_ex`: the updater that will handle v2.x.
3. Reading `fw_upgrade` in Ghidra shows where the key comes from. That's the route to decrypting v2.4 for your own analysis, and if the key is a constant shared by every unit, it's a finding to report.

## Going further

- Look at how a well-known open project signs its images (U-Boot's verified boot documentation, or MCUboot for microcontrollers) to see the standard pattern.
- Collect the version history of a product before analysing its newest release: the transition version is often the key to the rest.

## Recap

- Signing proves origin and doesn't hide anything; encryption hides content and needs a key the device must have.
- Encrypted images show high entropy end to end with no signatures; headers often reveal the scheme (`Salted__`, an IV field, block-size lengths).
- Signed images carry a fixed-size signature block, a certificate or key ID, or FIT signature nodes; strip them and the rest unpacks.
- Find where the device decrypts and verifies: the updater, the upload handler or the bootloader.
- Check whether flash holds plaintext, use older versions and the updater, or read the running device you own. Treat keys you find as findings, not things to publish.
