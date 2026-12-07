---
title: "Hunting for secrets"
summary: Where firmware hides passwords, keys, certificates and tokens, how to search an extracted filesystem for them, and how to judge what a find really means.
minutes: 17
status: draft
---
## Why secrets end up in firmware

Firmware is built once and copied onto every unit of a product. Anything a developer put into it, every customer's device carries too: a maintenance password, a private key used to sign or decrypt something, a token for the vendor's cloud service, a test account nobody removed. Finding those is often the quickest route from "I have the firmware" to "I understand how to get into this device", and the most common kind of finding in real firmware reviews.

This Lesson covers where to look, how to search, and how to judge what you find.

## The obvious places first

### Accounts and password hashes

Start in `/etc`:

- **`/etc/passwd`** lists the user accounts. Each line is `name:password:UID:GID:comment:home:shell`. An `x` in the password field means the hash is in `/etc/shadow`. A hash right there, or an **empty** field, is worth noting at once.
- **`/etc/shadow`** holds the [password hashes](term:password-hash). The prefix tells you the algorithm:

| Hash starts with | Algorithm | Notes |
| --- | --- | --- |
| `$1$` | MD5-crypt | Old and fast to crack |
| `$5$` / `$6$` | SHA-256 / SHA-512 crypt | Much slower to crack |
| `$y$` | yescrypt | Modern, slow by design |
| 13 characters, no `$` | DES crypt | Very old: only the first 8 characters of the password count |

Look for accounts whose shell is a real shell (`/bin/sh`, `/bin/ash`), especially **root** and anything that looks like a support or factory account. A hash can't be read directly, but weak or default passwords fall quickly to a cracking tool such as **hashcat** or **John the Ripper**, run against hashes from devices you own.

### Scripts and configuration

Start-up scripts and configuration files frequently contain credentials in **plain text**: a password passed to a service on its command line, a default admin password written into a settings file, Wi-Fi keys, the username and password for the vendor's update server.

### Keys and certificates

Private keys and certificates are easy to spot because they're mostly stored in the standard PEM text format:

```
-----BEGIN RSA PRIVATE KEY-----
-----BEGIN EC PRIVATE KEY-----
-----BEGIN PRIVATE KEY-----
-----BEGIN CERTIFICATE-----
```

A **certificate** is public by design. A **private key** is not. The interesting question is what a key is for: an HTTPS key for the device's own web interface, an SSH host key, a key that decrypts firmware updates, or a client key that authenticates the device to the vendor's cloud.

### Less obvious places

| Where | What turns up | How to read it |
| --- | --- | --- |
| Bootloader environment partition (`u-boot-env`) | Boot arguments, sometimes a console password, server addresses | `strings`, or `fw_printenv` with a config pointing at the dump; the first 4 bytes are a CRC |
| NVRAM or "factory" defaults | Default admin and Wi-Fi passwords, per-model settings | Often `key=value` text; `strings` |
| `factory`, `calibration` or `art` partitions | MAC addresses, serial numbers, per-device keys and certificates | Hex view; compare two units |
| SQLite databases (`*.db`) | Users, paired devices, cloud tokens | `sqlite3 file.db .dump` |
| Web interface JavaScript | Hidden pages, API endpoints, client-side "checks" with hardcoded values | Read it; search for `password`, `admin`, `debug` |
| CGI programs and web servers | Hardcoded backdoor accounts, debug parameters | `strings`, then a disassembler |
| Cloud client configuration (`cloud.ini`, `*.json`) | Server names, device secrets, MQTT credentials | Read it |
| The writable overlay on a chip dump | The owner's settings: changed passwords, Wi-Fi keys | As above; this is per-device |

## Searching systematically

Reading every file by hand doesn't scale. A few commands, run from the top of the extracted filesystem, find most of it:

```
# Words that tend to sit next to secrets
grep -rniE "passw(or)?d|passwd|secret|api_?key|token|private" --include='*.conf' --include='*.sh' --include='*.cfg' --include='*.ini' --include='*.json' --include='*.js' .

# Private keys and certificates, whatever their file name
grep -rlE "BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY" .
find . -name '*.pem' -o -name '*.key' -o -name '*.crt' -o -name '*.p12'

# Accounts that can log in
grep -vE ':(/bin/false|/sbin/nologin|/usr/sbin/nologin)$' etc/passwd
```

Secrets also hide inside **compiled programs**, where `grep` on file names won't help but `strings` will:

```
strings -n 6 usr/sbin/vendor_daemon | grep -iE "pass|key|token|admin|root"
```

Secrets that aren't text are harder. Look for:

- **Base64**: long runs of `A–Z a–z 0–9 + /` ending in `=` or `==`. Decode with `base64 -d`; keys and certificates are often stored this way.
- **Simple obfuscation**: a string XORed with one byte, or reversed. A program that "decodes" a password before using it is easy to follow in a disassembler, and the [Reverse a door lock's PIN](lab:reverse-the-pin) Lab is exactly this.
- **Raw key material**: 16 or 32 bytes of high-entropy data next to a call into a crypto library (`AES_set_decrypt_key`, `mbedtls_aes_setkey_dec`). The function that uses a key leads you to the key.

Well-known token formats are easy to search for, because they have fixed prefixes:

| Looks like | Probably |
| --- | --- |
| `-----BEGIN … PRIVATE KEY-----` | A private key in PEM format |
| `AKIA` followed by 16 capitals and digits | An AWS access key ID (with a secret key nearby) |
| `AIza` followed by 35 characters | A Google API key |
| `eyJ` … `.` … `.` | A JSON Web Token: base64-encoded JSON, readable once decoded |
| 32 or 64 hex characters | An MD5 or SHA-256 hash, or a hex-encoded key |
| `ssh-rsa AAAA…` or `ssh-ed25519 AAAA…` | An SSH public key (an `authorized_keys` entry: who is allowed in) |

An `authorized_keys` file in a root account's home is a quiet finding of its own: it lets whoever holds the matching private key log in, on every unit.

Community scripts such as **firmwalker** bundle dozens of these searches, and general-purpose secret scanners look for known token formats, such as cloud provider keys. They're good starting points, but they find candidates, not conclusions. Every hit needs a human look.

## Judging what you found

A string that looks like a password isn't automatically a finding. Ask three questions about each one.

**1. Is it real and used?** A password in a commented-out line, a test file or a sample configuration may never run. Follow it: which script or program uses it, and is that started at boot? The next Lesson covers how to trace that.

**2. Is it the same on every unit?** This is what decides how serious it is.

- **Shared by every unit**: a hardcoded root password, a private key built into the firmware, a fixed cloud token. Anyone with the firmware has it for every device of that model, which is often a serious issue.
- **Per device**: a key generated on first boot, a password derived from the serial number, a certificate unique to this unit. It matters, but only for this device. Note the derivation, though: a password made from the MAC address can be predicted for every unit.

Comparing two dumps from two units of the same product answers this quickly. If you only have the firmware update, anything inside it is, by definition, shared.

**3. What does it open?** A root password matters if there's a console or network service that accepts it. A TLS private key matters if it protects traffic someone could intercept. A cloud token matters if it reaches more than one customer's data.

## A worked example

In the camera filesystem from the previous Lesson:

```
$ grep -rlE "BEGIN (RSA |EC |)PRIVATE KEY" squashfs-root
squashfs-root/etc/ssl/device.key
$ grep -v nologin squashfs-root/etc/passwd
root:x:0:0:root:/root:/bin/sh
$ grep root squashfs-root/etc/shadow
root:$1$Xy7…:18900:0:99999:7:::
$ strings -n 6 squashfs-root/usr/bin/cloudd | grep -iE "key|secret|mqtt"
mqtt://iot.vendor-cloud.example:1883
device_secret=%s
```

Judging each:

- `/etc/ssl/device.key` is in the root filesystem, so it's **shared by every camera**. Its certificate (next to it) says it's the TLS key for the camera's local web interface: anyone with the firmware can impersonate any camera's web page to its owner. A finding.
- `root` has an MD5-crypt hash and a real shell. Whether it matters depends on whether any service accepts it: the next Lesson checks for telnet or SSH at boot.
- `cloudd` connects to MQTT on port **1883**: plain text. The `device_secret` comes from elsewhere (the `%s`), so look in the JFFS2 area's `cloud.ini`: per device, but sent unencrypted.

## Handling what you find

Secrets from firmware can unlock real devices and real services that belong to other people. Treat them with care:

- Use them only on devices you own or are authorised to test.
- **Never** use a cloud credential found in firmware to access the vendor's systems. That is unauthorised access, whatever the firmware says.
- Keep them out of public notes, screenshots and repositories.
- If you find a shared secret that affects other people's devices, report it to the vendor through their security contact, as described in [Legal and ethical ground rules](lesson:getting-started/legal-and-ethics).

## Try it on the Bench

[From flash dump to console login](lab:dump-to-login) gives you a home router with a console that asks for a login. Dump its flash, unpack the root filesystem on your own machine, find the account a technician uses and where its password is set, then log in on the console.

## Going further

- Compare two chip dumps of the same model: every byte that differs outside the writable area is per-device data worth understanding.
- Write your own short search script for the patterns you use most, and run it on every new filesystem.

## Recap

- Start with `/etc/passwd` and `/etc/shadow`, start-up scripts, configuration files and PEM keys.
- Search with `grep`, `find` and `strings`; scanners find candidates, not conclusions.
- For every find, ask whether it's used, whether it's shared by every unit, and what it opens.
- Shared secrets are the serious ones. Use what you find only on devices you're authorised to test, and report what affects others.
- Look beyond `/etc`: bootloader environment, factory partitions, databases, web JavaScript, cloud configs and the writable overlay.
- Recognise base64, simple obfuscation and fixed-prefix tokens; follow crypto calls to raw keys.
