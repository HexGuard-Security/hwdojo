---
title: "Hunting for secrets"
summary: Where firmware hides passwords, keys, certificates and tokens, how to search an extracted filesystem for them, and how to judge what a find really means.
minutes: 8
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

Community scripts such as **firmwalker** bundle dozens of these searches, and general-purpose secret scanners look for known token formats, such as cloud provider keys. They're good starting points, but they find candidates, not conclusions. Every hit needs a human look.

## Judging what you found

A string that looks like a password isn't automatically a finding. Ask three questions about each one.

**1. Is it real and used?** A password in a commented-out line, a test file or a sample configuration may never run. Follow it: which script or program uses it, and is that started at boot? The next Lesson covers how to trace that.

**2. Is it the same on every unit?** This is what decides how serious it is.

- **Shared by every unit**: a hardcoded root password, a private key built into the firmware, a fixed cloud token. Anyone with the firmware has it for every device of that model, which is often a serious issue.
- **Per device**: a key generated on first boot, a password derived from the serial number, a certificate unique to this unit. It matters, but only for this device. Note the derivation, though: a password made from the MAC address can be predicted for every unit.

Comparing two dumps from two units of the same product answers this quickly. If you only have the firmware update, anything inside it is, by definition, shared.

**3. What does it open?** A root password matters if there's a console or network service that accepts it. A TLS private key matters if it protects traffic someone could intercept. A cloud token matters if it reaches more than one customer's data.

## Handling what you find

Secrets from firmware can unlock real devices and real services that belong to other people. Treat them with care:

- Use them only on devices you own or are authorised to test.
- **Never** use a cloud credential found in firmware to access the vendor's systems. That is unauthorised access, whatever the firmware says.
- Keep them out of public notes, screenshots and repositories.
- If you find a shared secret that affects other people's devices, report it to the vendor through their security contact, as described in [Legal and ethical ground rules](lesson:getting-started/legal-and-ethics).

## Try it on the Bench

[From flash dump to console login](lab:dump-to-login) gives you a home router with a console that asks for a login. Dump its flash, unpack the root filesystem on your own machine, find the account a technician uses and where its password is set, then log in on the console.

## Recap

- Start with `/etc/passwd` and `/etc/shadow`, start-up scripts, configuration files and PEM keys.
- Search with `grep`, `find` and `strings`; scanners find candidates, not conclusions.
- For every find, ask whether it's used, whether it's shared by every unit, and what it opens.
- Shared secrets are the serious ones. Use what you find only on devices you're authorised to test, and report what affects others.
