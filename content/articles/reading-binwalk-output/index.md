---
title: "Three Binwalk matches, two files"
summary: "A tiny display update shows how a file inside another file can fool a reader, and how to account for the missing bytes."
status: draft
cover: ./cover.svg
coverAlt: A binwalk scan with offsets on the left and descriptions on the right, and the same results drawn underneath as a bar of the image’s parts with the gaps marked
related:
  - lesson:firmware-analysis/inside-an-image
  - lesson:firmware-analysis/filesystems-and-extraction
  - term:binwalk
  - term:magic-bytes
  - term:entropy
---
A release engineer sends over a 64 KiB demo package for a classroom display. The build notes list two assets, a logo and a compressed bundle of fonts. A colleague looking at the Binwalk report counts three. Has someone shipped an extra file?

Before we decide, give the two people a pencil and a strip of paper. The most useful part of this report is the distance between the numbers.

## Sketch the package

This is a teaching example. We've shortened the descriptions and combined the reported offsets with sizes from the packaging record. The sizes are in bytes. A real report may leave some sizes out.

| Offset | Description | Recorded length |
| --- | --- | --- |
| 4,096 | PNG image | 12,288 |
| 4,160 | zlib stream | unknown |
| 16,384 | gzip data | 32,768 |

An **offset** counts bytes from the beginning of the file, starting at zero. A **signature** is a pattern or structure associated with a format. [Binwalk](https://github.com/ReFirmLabs/binwalk) can recognise a structure wherever it occurs in the data. Each row represents a match. The report has no obligation to produce the same number of rows as the build team's packing list.

Start with the logo. It begins at 4,096 and takes up 12,288 bytes. Add the two numbers and you get 16,384, the first byte *after* the image. The logo occupies bytes 4,096 through 16,383 inclusive.

That puts the second match just **64 bytes into the PNG**.

## Give the second match a parent

A PNG can contain a compressed stream of image data. The [PNG specification on compression](https://www.w3.org/TR/png-3/#10Compression) explains how PNG uses the zlib format. Finding a zlib header inside a PNG is entirely plausible.

Does the offset alone prove that this particular match is image data? No. For the classroom package we can check the build team's PNG chunk listing. It puts the first byte of the first IDAT chunk's data at 4,160. That independent record explains why the scanner noticed something there.

On the strip of paper, put a small mark **inside** the logo. Starting a new rectangle at 4,160 and ending the logo there would shrink a 12 KiB picture to 64 bytes. That's the cost of treating every row as a boundary.

## Balance the byte count

The compressed font bundle starts at 16,384 and ends just before 49,152. The package ends at 65,536. We can now account for the whole strip.

| Start | End, excluded | Bytes | What we know |
| --- | --- | --- | --- |
| 0 | 4,096 | 4,096 | Leading region |
| 4,096 | 16,384 | 12,288 | Logo, including its stream |
| 16,384 | 49,152 | 32,768 | Font bundle |
| 49,152 | 65,536 | 16,384 | Trailing region |

The two named assets account for 44 KiB. That leaves 20 KiB outside them. The packaging record for our fictional display reserves 4 KiB for metadata and fills the end of the package to a fixed size. Without that record, “leading region” and “trailing region” would be the honest labels.

## When a size is missing

Try covering the length column with your hand. Would the first two offsets now imply a 64-byte logo? The only distance you know is the space between the two matches. You have lost the evidence that told you how far the first structure extends.

This distinction matters when someone shares a machine-generated report. The [Binwalk v3 result documentation](https://docs.rs/binwalk/latest/binwalk/signatures/common/struct.SignatureResult.html) describes how an unspecified size can result in an assumed boundary at the following signature or the end of the file. Mark an inferred boundary in pencil until another record supports it.

A graph of entropy can also be tempting. Both compressed and encrypted regions can look very irregular. A high reading alone cannot tell you which you have, and a quiet stretch on a signature report can still contain important data.

## The note that closes the review

> The package contains two documented assets. The third match starts inside the logo at the location recorded for its compressed data. The package layout accounts for all 65,536 bytes.

That conclusion is deliberately narrow. The arithmetic answers the question about the extra file. Authenticity, compatibility and the quality of the fonts each need their own evidence.
