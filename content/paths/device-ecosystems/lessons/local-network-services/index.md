---
title: Local network services
summary: The services devices offer on the home network (web admin pages, discovery, UPnP, local control APIs, forgotten debug services), how to find them, and what to test.
minutes: 9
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

## Recap

- A device on the network is a host; embedded Linux devices often run several services.
- Scan your own device and match each open port to the firmware's service list.
- Expect web admin pages, mDNS and SSDP discovery, UPnP, local control APIs and leftover debug services.
- Test authentication, injection, which interfaces services listen on, browser-driven requests, and hidden extra commands.
