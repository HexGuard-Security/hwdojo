---
title: Legal and ethical ground rules
summary: Decide whether a piece of hardware research is authorised, spot the laws and contracts it can touch, and report what you find responsibly.
minutes: 8
status: published
---
## Why this Lesson comes first

The techniques on hwdojo are the same ones a criminal would use. What makes your work legitimate is not the tool or the skill but the **authorisation** behind it and the **care** you take with what you find. This Lesson gives you a working framework for both. You will come back to it every time you pick up a new device.

:::legal
This Lesson is general education, not legal advice. Laws differ between countries and change over time. If your work could carry real legal risk, talk to a lawyer who knows technology law where you live.
:::

## Owning a device is not the same as being authorised

A common beginner assumption is "I bought it, so I can do anything to it." Ownership covers a lot, but not everything. Think of a modern device as several things bundled together, each with its own owner:

| Part of the device | Who it belongs to |
| --- | --- |
| The physical device | You, once you buy it |
| The firmware on it | Usually licensed to you, not sold |
| Accounts and cloud services | The vendor's systems |
| Data stored on it | May belong to other people |
| The radio spectrum it uses | Regulated by the state |

Opening the case, probing the board and reading the flash chip of a device you own is the core of this hobby and is widely practised. Problems start when your work reaches something that is not yours: a vendor's cloud server, another person's data, a network you were not invited onto, or radio transmissions that interfere with others.

**Authorisation** means a person with the right to say yes has said yes to a defined scope. For your own bench devices, that person is you, within the limits above. For professional work it is the system's owner, and it should be **in writing**: which devices, which techniques, which dates, and who to call when something goes wrong.

## The families of law you will meet

You do not need to memorise statutes, but you should recognise the main families so you know when to slow down.

**Computer misuse laws.** Most countries make it a crime to access a computer without authorisation or beyond the access you were given. Examples include the Computer Fraud and Abuse Act (CFAA) in the United States, the Computer Misuse Act in the United Kingdom, and the Information Technology Act, 2000 in India. An embedded device is a computer for these purposes. The risk is highest when your work touches systems you do not own, such as a vendor's servers reached through a device's credentials.

**Copyright and anti-circumvention.** Firmware is copyrighted software. Several jurisdictions also restrict bypassing technical protections such as encryption or locked bootloaders. In the US this is section 1201 of the Digital Millennium Copyright Act, which has periodically renewed exemptions for good-faith security research. Other regions have their own versions. Publishing a vendor's full firmware image can be a copyright problem even when your research was fine.

**Contracts.** End-user licence agreements and terms of service often forbid reverse engineering. How enforceable those clauses are varies a great deal by jurisdiction, but breaking one can still have consequences. Non-disclosure agreements from an employer or client are a separate, stronger obligation.

**Sector rules.** Radio equipment is licensed, so modifying a device to transmit outside its approved settings can break radio regulations. Medical devices and vehicles carry safety regulation on top of everything else. Some security tools and techniques also fall under export controls in some countries.

**Data protection.** A second-hand device may hold another person's Wi-Fi passwords, photos or account tokens. Privacy law in many places limits what you may do with personal data you come across, even by accident.

## Three questions before you start

Before any new project, answer these honestly:

1. **Who owns everything my work will touch?** Include the cloud services, networks and data, not just the device.
2. **Who said yes, and to what?** For your own device, are you staying within it? For anyone else's, is the scope written down?
3. **What could go wrong for other people?** A bricked device of your own is your loss. A crashed production system or a leaked customer database is someone else's.

If you cannot answer all three clearly, stop and fix that first.

## When you find a vulnerability

Sooner or later you will find a real flaw in a real product. The accepted practice is **coordinated disclosure**: you tell the vendor privately, give them reasonable time to fix it, and publish only after a fix is available or the deadline passes.

- **Find the right contact.** Look for a security page, a `security.txt` file on the vendor's website, a product security incident response team (PSIRT), or a bug bounty programme. Bug bounty rules often include a safe-harbour statement that tells you what testing is authorised.
- **Report clearly.** Describe the affected product and version, the impact, and the steps to reproduce. Leave out anything that is not needed to understand the flaw.
- **Agree on timing.** Many researchers work to a deadline of around 90 days, adjusted for how hard the fix is and how actively the vendor is responding.
- **Use a coordinator if needed.** If the vendor does not respond, a national CERT, such as CERT-In in India, or a coordinator such as CERT/CC can help.
- **Publish responsibly.** When you write up the work, explain the flaw and the fix. Avoid releasing ready-made attack tools against unpatched devices.

## Keep records

Write down what you did, when, on which device, and under what authorisation. Keep photos and logs. Good records make your work reproducible, help the vendor fix the problem, and show your good faith if anyone later questions what you did.

## Ethics beyond the law

Something legal can still be wrong. A few principles hold up across countries and situations:

- **Minimise harm.** Prefer techniques that do not damage, disrupt or expose others.
- **Respect other people's data.** If you find personal data on a device, do not read further than you need, and do not keep or share it. Wipe it when you are done.
- **Take extra care with safety-critical devices.** Medical devices, vehicles and industrial controls can hurt people. Test them only on your own isolated hardware, and get expert guidance before going further.
- **Be honest about impact.** Do not exaggerate a finding for attention, and do not play down a serious one to avoid trouble.

## How this applies on hwdojo

Every Lab on hwdojo runs on the Bench: emulated boards built for practice, so you are authorised by design. The habits still matter. Each Lab ends in a Flag that is made for your Account alone, so it only ever completes the Lab for you. Don't share Flags or walkthroughs that reveal them; talking about techniques is welcome. And use the skills you build here only on devices you own or have written permission to test.

## Common situations

General guidance only; local law varies, and this isn't legal advice.

| Situation | Generally |
| --- | --- |
| Opening, measuring and dumping a device you own | Fine for research and repair in most places |
| Publishing photos and your analysis of your own device | Usually fine; avoid publishing the vendor's complete firmware or keys |
| Testing a device at work | Only with written permission from whoever owns and is responsible for it |
| Using credentials found in firmware on the vendor's servers | Not without the vendor's permission: that's accessing their systems |
| Scanning or probing other people's devices on the internet | Not without permission |
| Listening to radio signals | Broadly legal in many countries, with exceptions (some services may not be decoded or disclosed) |
| Transmitting, jamming or replaying radio signals | Licensed and regulated; jamming is illegal almost everywhere |
| Bypassing a protection to repair or research your own device | Depends on local anti-circumvention law; research and repair exemptions vary |
| Reporting a vulnerability to a vendor | Encouraged; follow coordinated disclosure |

## Recap

- Authorisation, not skill, separates research from crime. For anyone else's system, get it in writing with a clear scope.
- Owning a device does not make you the owner of its firmware, its cloud services, or the data on it.
- Know the law families: computer misuse, anti-circumvention, contracts, sector rules and data protection.
- Report vulnerabilities through coordinated disclosure, keep records, and minimise harm to others.
- Most everyday situations have a clear answer: your own device is yours; other people's systems, servers and the radio spectrum need permission or licences.
