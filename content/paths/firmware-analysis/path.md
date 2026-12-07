---
title: Firmware analysis
level: CHH
icon: memory
summary: Get a device's firmware, take the image apart, unpack its filesystem, and find the credentials, keys and forgotten services inside.
status: draft
modules:
  - slug: get-it
    title: Getting the image
    items:
      - lesson: getting-the-image
  - slug: take-it-apart
    title: Taking it apart
    items:
      - lesson: inside-an-image
      - lesson: filesystems-and-extraction
      - lesson: encrypted-and-signed-images
  - slug: read-it
    title: Reading what's inside
    items:
      - lesson: hunting-secrets
      - lesson: reading-what-you-found
      - lab: dump-to-login
---
Firmware is the software a device runs, and most of what a product does is decided there. This Path starts with a firmware image, whether downloaded, captured or read off a flash chip, and takes it apart: the headers and compressed parts, the filesystem inside, and finally the files that matter, where credentials, keys and forgotten debug services are found.

You need a Linux machine (or a virtual machine) with a few free tools. Each Lesson says which ones. Everything is open from the start.
