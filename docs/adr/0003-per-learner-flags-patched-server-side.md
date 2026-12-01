# Flags are per-Learner and patched into firmware on the server

Every Learner gets their own Flag for a Lab. The server derives it from a server-only key (one per environment), the Account, the Lab and a per-Lab Flag version. It is never stored, only recomputed to check a submission. The server patches the Flag into the Lab's firmware and serves that firmware image to the Learner's Bench, so the Flag never crosses the network on its own. Each Lab's design decides how the Flag is encoded inside the binary.

Because the Bench runs in the browser, anyone willing to reverse the firmware or read emulator memory can always recover their *own* Flag. That is the skill hwdojo teaches, so we accept it. What we defend against is copy-paste sharing (another Learner's Flag never works) and cheap shortcuts (no plain Flag in network traffic, no plain Flag string in the binary). Walkthroughs can't be stopped and we don't try.

We considered shared Flags (one leaked post makes them worthless) and v1's approach of sending the Flag to the browser and patching it there (the network tab gave it away without doing the Lab). Checks can't release the Flag either, because Steps never gate it (ADR 0001).

## Consequences

- Flags prove completion only. Paid access is checked where the Bench and firmware are served, never through Flags.
- Every Lab's committed firmware carries one fixed-length placeholder. The content build fails unless it appears exactly once at the declared length, with the encoding declared in the Lab's metadata, and no real-looking Flag is present.
- Submissions are rate-limited per Account per Lab (10 per minute) and across all Labs (about 60 per hour), and the response says when to retry instead of locking the Account. Matching ignores surrounding whitespace and case, accepts the `hwdojo{…}` wrapper or not, and compares in constant time. The format is `hwdojo{<word>_<16 hex>}`.
- A valid Flag that belongs to another Account (checked only against Accounts that opened that Lab's Bench) is rejected like any wrong Flag and recorded as a Sharing event for Admins. Nothing is penalised automatically.
- Wrong guesses are not stored, only counts and timestamps for rate limiting. Deleting an Account removes its attempts and Sharing events, and anonymises Sharing events that name it as the source.
- Rotating Flags (a version bump per Lab, or a new key if one is compromised) changes future Flags only. Completed Progress is never revoked.
