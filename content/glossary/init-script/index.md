---
title: Init script
aka:
- start-up script
- rcS
definition: A script run at boot, by init, that starts a device’s services; reading them shows what a device runs and exposes.
status: draft
related:
- lesson:firmware-analysis/reading-what-you-found
- term:busybox
---
On BusyBox systems, /etc/inittab names the start-up script, usually /etc/init.d/rcS, which runs the service scripts in order. Passwords passed on command lines and debug services left on are often found there.
