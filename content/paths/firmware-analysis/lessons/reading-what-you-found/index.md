---
title: "Reading what you found"
summary: Follow the device's start-up from init to its running services, map what it exposes on the network, pick out the vendor's own programs, and decide where to dig next.
minutes: 17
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

Here's what that looks like in a typical camera's files:

```
$ cat etc/inittab
::sysinit:/etc/init.d/rcS
ttyS0::respawn:/sbin/getty -L ttyS0 115200 vt100      ← console asks for a login
::shutdown:/bin/umount -a -r

$ cat etc/init.d/rcS
#!/bin/sh
mount -a
/etc/init.d/S10network start
[ -f /mnt/mtd/debug ] && telnetd -l /bin/sh &          ← a root shell, if a file exists
/usr/bin/cloudd -c /mnt/mtd/cloud.ini &
/usr/sbin/httpd -h /www -p 80 &
```

Two lines deserve attention: `telnetd -l /bin/sh` gives a shell **without a login** whenever `/mnt/mtd/debug` exists, and `/mnt/mtd` is the writable partition, so anyone who can create a file there (through a file upload bug, say, or a chip write) turns on an open root shell. And `cloudd` reads the per-device cloud configuration found in the previous Lesson.

Read these scripts top to bottom. They are usually short shell scripts, and they show you the commands each service is started with, including passwords passed as arguments, debug options left on, and services started only when a file or setting exists.

## What it exposes

A program started at boot matters most if you can reach it. Look for anything that listens:

- **Remote shells:** `telnetd`, `dropbear` (a small SSH server) or `sshd`. A `telnetd` started unconditionally in a production image is a classic finding, especially next to a weak or fixed root password.
- **The web server:** `httpd`, `lighttpd`, `uhttpd`, `boa` or `mini_httpd`, with its configuration file. The configuration tells you the web root and which programs handle requests (**CGI** programs, often in `/www/cgi-bin/`). Those programs receive input straight from the network, so they're the device's main attack surface.
- **Other network services:** UPnP, RTSP for camera streams, MQTT clients, SNMP, the vendor's own discovery or management service on an unusual port.
- **The console:** what `inittab` puts on the serial port.

Search the start-up scripts and configuration for port numbers and listening options (`-p`, `port=`, `listen`), and note each service with how it's started and whether it needs a login.

| Service | Usual port | What to check |
| --- | --- | --- |
| telnetd | 23 | Started unconditionally? With `-l /bin/sh` (no login)? Which password does root have? |
| dropbear, sshd | 22 | Password login allowed? Shipped host keys (shared by every unit)? `authorized_keys`? |
| Web server and CGI | 80, 443, 8080 | Which programs handle requests; which pages need a login |
| UPnP / SSDP | 1900 (UDP), plus an HTTP port | What it exposes; whether it accepts port-mapping requests |
| RTSP | 554 | Camera streams: is a login required? |
| MQTT client | 1883 (plain), 8883 (TLS) | Where it connects, with what credentials |
| SNMP | 161 (UDP) | Default community strings such as `public` and `private` |
| Vendor daemons | Unusual ports | Strings: commands, debug options, authentication |

The [Local network services](lesson:device-ecosystems/local-network-services) Lesson covers testing these on a running device.

## Telling the vendor's code apart

Most of an embedded filesystem is open-source software everyone uses: BusyBox, the C library, OpenSSL, the web server. The vendor's own programs are fewer, and they're where unusual bugs and undocumented features live. To find them:

- **Look for unfamiliar names** in `/usr/sbin`, `/usr/bin` and `/bin`, especially ones carrying the vendor's or product's name.
- **Check what the scripts start.** A daemon started at boot that isn't a standard tool is a prime candidate.
- **Read their strings.** `strings -n 6` on a binary shows its messages, command names, file paths, URLs and format strings. That's often enough to see what a program does, which commands it accepts, and which hidden options it has.

For the open-source parts, the useful fact is the **version**. Library file names (`libssl.so.1.0.0`), `--version` banners in strings, and BusyBox's own banner show what versions the device ships. Old components are common in firmware. Check versions against public vulnerability databases, and remember a version number is a lead to verify, not proof the device is affected: vendors sometimes patch without changing the number.

### Following input to dangerous functions

In the vendor's network-facing programs (CGI programs and daemons), the classic bugs come from input reaching a function that trusts it. `strings` and a list of imported functions (`readelf -s` or Ghidra's symbol table) tell you which of these a program uses:

| Function | Risk when it receives network input |
| --- | --- |
| `system`, `popen`, `execve` | Command injection: input becomes part of a shell command |
| `strcpy`, `strcat`, `sprintf`, `gets` | Buffer overflows: no length limit |
| `sscanf` with `%s` | Buffer overflows |
| `memcpy` with a length from the request | Buffer overflows |
| `fopen` with a name from the request | Path traversal: reading or writing other files |

A format string near a `system` call, such as `ping -c 1 %s` or `nvram set hostname=%s`, is worth following: where does `%s` come from, and is it filtered? Confirm by reading the code in a disassembler, and test only on your own device.

### Known vulnerabilities in components

For the open-source parts, build a list of components and versions (a **software bill of materials**). Tools such as `syft` produce one from an extracted filesystem, and scanners such as `cve-bin-tool` or `grype` match it against vulnerability databases. Treat the output as leads: confirm each version, check whether the vulnerable feature is built in and reachable, and remember vendors sometimes backport fixes without changing version numbers.

## Where to go next

By now you have a list: the services that start, which ones are reachable, the credentials and keys you found, and the vendor's own programs. Each leads somewhere:

- **Credentials plus a reachable service:** try them on the device, if it's yours, through the console or the network.
- **The vendor's programs:** read them more deeply with a disassembler such as **Ghidra**, which turns machine code back into readable functions. That is the subject of later Paths.
- **Run a program without the device:** tools such as **QEMU** can run a single MIPS or ARM program on your computer (`qemu-mips-static` inside the extracted filesystem) so you can try it out. Expect to fake some of the hardware it expects.
- **Write it up.** For each finding, note where it is (file and line, or offset), what it allows, whether it's shared by every unit, and how you confirmed it. Good notes are what turn an afternoon of digging into a report a vendor can act on.

## Going further

- Draw the boot chain and the listening services for one device as a single diagram; it becomes the first page of a report.
- Read a few published advisories for embedded web interfaces: most describe exactly the input-to-`system()` pattern above.

## Recap

- Follow the start-up chain: init, `/etc/inittab`, `rcS`, then each service script in order.
- List what listens: remote shells, the web server and its CGI programs, other network services, and the console.
- Separate the vendor's programs from common open-source ones. Read their strings, and check the open-source versions.
- Turn each lead into a next step: test credentials on your own device, disassemble, emulate, and write it up.
- Conditional services (started when a file or setting exists) and network input reaching `system()` or unbounded copies are classic findings.
- A software bill of materials plus a vulnerability scanner gives leads on old components; confirm each one.
