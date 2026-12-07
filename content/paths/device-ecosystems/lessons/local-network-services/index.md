---
title: Local network services
summary: The services devices offer on the home network (web admin pages, discovery, UPnP, local control APIs, forgotten debug services), how to find them, and what to test.
minutes: 14
status: draft
---
## The device as a network host

Once a device joins your network it's a computer on it, and often a generous one. Embedded Linux devices in particular tend to run several services: a web page for setup, a discovery responder so the app can find them, a local control API, and sometimes things nobody meant to ship.

## Finding them

Start with a **port scan** of the device's address on your own network (for example with nmap), covering all TCP ports and the common UDP ones. Then compare with what the firmware says should be running: the init scripts and service list from [Firmware analysis](lesson:firmware-analysis/reading-what-you-found) explain each open port.

## What you'll typically find

- **Web admin pages.** Setup and status pages, often with default or no passwords, and a long history of command injection: a "ping test" or "set hostname" field that passes your input to a shell.
- **Discovery.** **mDNS** (port 5353, the protocol behind names like `plug.local`) and **SSDP** (UDP 1900, part of UPnP) announce the device and its services. They reveal model, firmware version and sometimes more.
- **UPnP.** Besides discovery, UPnP lets devices describe and control services. Routers that implement UPnP's port mapping let any device on the LAN open ports to the internet, which malware has abused.
- **Local control APIs.** HTTP, TCP or UDP interfaces the app uses when it's on the same network, so it keeps working if the cloud is down. Many accept commands from anyone on the LAN, with no authentication or a key that's the same on every unit.
- **Debug services.** Telnet, a root shell on an odd port, a GDB server, a vendor diagnostics daemon. Left over from development and enabled in production builds.

## What to test

- Does each service need **authentication**, and are the credentials unique per device?
- Do inputs reach a **shell or file path**? Test fields for injection with harmless commands on your own device.
- Do services listen on **all interfaces**, including a guest Wi-Fi or the WAN side of a router?
- Is there a **cross-site request** risk? A web page you visit in your browser can send requests to devices on your LAN; local APIs without authentication or CSRF protection can be driven from a malicious website.
- Does the local API offer **more** than the app uses: firmware upload, factory reset, debug commands?

## A worked example: one device, end to end

Your own network video recorder:

```
$ nmap -sV -p- 192.168.50.40
80/tcp    open  http      Embedded web server
554/tcp   open  rtsp
8000/tcp  open  http-alt  Vendor SDK port
9527/tcp  open  unknown
```

1. **Port 80:** the login page; its JavaScript calls `/cgi-bin/api.cgi?cmd=...`. The firmware (see [Reading what you found](lesson:firmware-analysis/reading-what-you-found)) shows which commands need a session.
2. **Port 554:** RTSP. Does `rtsp://192.168.50.40/stream1` play without credentials? On your own device, try it with a media player.
3. **Port 8000:** the vendor SDK port used by its desktop app; its protocol is in the vendor's SDK documentation or the app.
4. **Port 9527:** not in any documentation. The firmware shows it's started by `debugd` and offers a console after a fixed password: a leftover debug service.

Four services, each with its own question, and the last is the most serious finding.

## Discovery output is evidence

```
$ avahi-browse -art | grep -A3 NVR
=  eth0 IPv4 NVR-3F2A   _http._tcp   local
   hostname = [nvr-3f2a.local]
   txt = ["model=NVR-8C" "fw=4.2.1" "sn=3F2A001"]
```

mDNS and SSDP announcements give model, firmware version and serial number to anyone on the network: useful for an inventory, and a privacy and reconnaissance concern worth noting.

## What good looks like

- Only the **services the product needs**, each listed in its documentation.
- **Authentication on every service**, with per-device credentials set at first use, never a shared default.
- **No debug services** in production builds.
- Inputs validated; **no shell commands built from request data**.
- Web interfaces protected against **cross-site requests** (CSRF tokens, checking the Origin header) and DNS rebinding (checking the Host header).

## Recap

- A device on the network is a host; embedded Linux devices often run several services.
- Scan your own device and match each open port to the firmware's service list.
- Expect web admin pages, mDNS and SSDP discovery, UPnP, local control APIs and leftover debug services.
- Test authentication, injection, which interfaces services listen on, browser-driven requests, and hidden extra commands.
- Work through every listening port with the firmware beside you; undocumented ports are often debug leftovers.
- Discovery announcements leak model, version and serial; good devices expose only authenticated, documented services.
