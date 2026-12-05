---
title: "Reading what you found"
summary: Follow the device's start-up from init to its running services, map what it exposes on the network, pick out the vendor's own programs, and decide where to dig next.
minutes: 8
status: draft
---
## From files to behaviour

An extracted filesystem tells you what's **on** the device. The next question is what the device **does**: which programs it starts, which ones listen on the network or the console, and which of them the vendor wrote. Answering that turns a pile of files into a short list of places worth a closer look, which is where firmware analysis meets the rest of this course.

All of it comes from reading files. You don't need to run anything yet.

## Following the boot

When the kernel has started, it runs one program: **init**. Everything else the device runs is started by init or by the scripts it calls. Follow that chain and you know exactly what runs at boot.

::figure[The start-up chain on a typical small Linux device. Each step is a file you can read in the extracted filesystem.]{src="./boot-chain.svg" alt="Four boxes joined by arrows. Kernel starts /sbin/init (often BusyBox). Init reads /etc/inittab. Inittab runs /etc/init.d/rcS, which starts the services in /etc/init.d or /etc/rc.d in order. The services box lists examples: the web server, telnetd or dropbear, and the vendor's own daemon."}

Where to look depends on the system:

- **BusyBox init** reads **`/etc/inittab`**. Lines with `sysinit` run a start-up script, usually [`/etc/init.d/rcS`](term:init-script). Lines with `askfirst` or `respawn` on a console device, such as `ttyS0::respawn:/bin/sh`, decide what the serial console gives you, sometimes a root shell with no login at all.
- **`rcS`** typically runs every script in `/etc/init.d/` whose name starts with `S`, in order (`S10network`, `S50httpd`…), or runs commands directly.
- **OpenWrt** uses `procd`: services are scripts in `/etc/init.d/`, and the ones enabled at boot are linked from `/etc/rc.d/`.
- **systemd** systems keep unit files in `/etc/systemd/system/` and `/lib/systemd/system/`.

Read these scripts top to bottom. They are usually short shell scripts, and they show you the commands each service is started with, including passwords passed as arguments, debug options left on, and services started only when a file or setting exists.

## What it exposes

A program started at boot matters most if you can reach it. Look for anything that listens:

- **Remote shells:** `telnetd`, `dropbear` (a small SSH server) or `sshd`. A `telnetd` started unconditionally in a production image is a classic finding, especially next to a weak or fixed root password.
- **The web server:** `httpd`, `lighttpd`, `uhttpd`, `boa` or `mini_httpd`, with its configuration file. The configuration tells you the web root and which programs handle requests (**CGI** programs, often in `/www/cgi-bin/`). Those programs receive input straight from the network, so they're the device's main attack surface.
- **Other network services:** UPnP, RTSP for camera streams, MQTT clients, SNMP, the vendor's own discovery or management service on an unusual port.
- **The console:** what `inittab` puts on the serial port.

Search the start-up scripts and configuration for port numbers and listening options (`-p`, `port=`, `listen`), and note each service with how it's started and whether it needs a login.

## Telling the vendor's code apart

Most of an embedded filesystem is open-source software everyone uses: BusyBox, the C library, OpenSSL, the web server. The vendor's own programs are fewer, and they're where unusual bugs and undocumented features live. To find them:

- **Look for unfamiliar names** in `/usr/sbin`, `/usr/bin` and `/bin`, especially ones carrying the vendor's or product's name.
- **Check what the scripts start.** A daemon started at boot that isn't a standard tool is a prime candidate.
- **Read their strings.** `strings -n 6` on a binary shows its messages, command names, file paths, URLs and format strings. That's often enough to see what a program does, which commands it accepts, and which hidden options it has.

For the open-source parts, the useful fact is the **version**. Library file names (`libssl.so.1.0.0`), `--version` banners in strings, and BusyBox's own banner show what versions the device ships. Old components are common in firmware. Check versions against public vulnerability databases, and remember a version number is a lead to verify, not proof the device is affected: vendors sometimes patch without changing the number.

## Where to go next

By now you have a list: the services that start, which ones are reachable, the credentials and keys you found, and the vendor's own programs. Each leads somewhere:

- **Credentials plus a reachable service:** try them on the device, if it's yours, through the console or the network.
- **The vendor's programs:** read them more deeply with a disassembler such as **Ghidra**, which turns machine code back into readable functions. That is the subject of later Paths.
- **Run a program without the device:** tools such as **QEMU** can run a single MIPS or ARM program on your computer (`qemu-mips-static` inside the extracted filesystem) so you can try it out. Expect to fake some of the hardware it expects.
- **Write it up.** For each finding, note where it is (file and line, or offset), what it allows, whether it's shared by every unit, and how you confirmed it. Good notes are what turn an afternoon of digging into a report a vendor can act on.

## Recap

- Follow the start-up chain: init, `/etc/inittab`, `rcS`, then each service script in order.
- List what listens: remote shells, the web server and its CGI programs, other network services, and the console.
- Separate the vendor's programs from common open-source ones. Read their strings, and check the open-source versions.
- Turn each lead into a next step: test credentials on your own device, disassemble, emulate, and write it up.
