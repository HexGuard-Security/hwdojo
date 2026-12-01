#!/usr/bin/env python3
"""
Puts staging.hwdojo.com on the hwdojo tunnel behind Cloudflare Access. Idempotent.
  CLOUDFLARE_API_TOKEN=… ALLOW_EMAILS=a@x,b@y python3 ops/cloudflare_staging.py
Order matters: Access apps first, then DNS, then the tunnel rule, so the hostname is
never reachable unprotected. Prints a new service token's secret once (to stdout, as
KEY=value lines meant for /etc/hwdojo/staging.deploy.env); it can't be read again.
"""
import json, os, sys, urllib.request

TOKEN = os.environ["CLOUDFLARE_API_TOKEN"]
EMAILS = [e.strip() for e in os.environ.get("ALLOW_EMAILS", "").split(",") if e.strip()]
HOST = "staging.hwdojo.com"
ORIGIN = "http://127.0.0.1:4174"
TUNNEL = "hwdojo"
TOKEN_NAME = "hwdojo-staging-ci"


def api(method, path, body=None):
    req = urllib.request.Request(
        f"https://api.cloudflare.com/client/v4{path}",
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req) as r:
            data = json.load(r)
    except urllib.error.HTTPError as e:
        data = json.load(e)
    if not data.get("success"):
        sys.exit(f"{method} {path} failed: {data.get('errors')}")
    return data["result"]


def log(msg):
    print(f"==> {msg}", file=sys.stderr)


acc = api("GET", "/accounts")[0]["id"]
zone = api("GET", "/zones?name=hwdojo.com")[0]["id"]

# ---- service token for CI smoke tests ----
tokens = {t["name"]: t for t in api("GET", f"/accounts/{acc}/access/service_tokens")}
if TOKEN_NAME in tokens:
    token_id = tokens[TOKEN_NAME]["id"]
    log(f"service token {TOKEN_NAME} exists (secret not shown again)")
else:
    t = api("POST", f"/accounts/{acc}/access/service_tokens", {"name": TOKEN_NAME, "duration": "8760h"})
    token_id = t["id"]
    print(f"CF_ACCESS_CLIENT_ID={t['client_id']}")
    print(f"CF_ACCESS_CLIENT_SECRET={t['client_secret']}")
    log(f"created service token {TOKEN_NAME}")

# ---- Access applications (protect before exposing) ----
apps = {a["name"]: a for a in api("GET", f"/accounts/{acc}/access/apps")}


def ensure_app(name, domain, policies):
    body = {"name": name, "domain": domain, "type": "self_hosted", "session_duration": "24h",
            "app_launcher_visible": False, "policies": policies}
    if name in apps:
        api("PUT", f"/accounts/{acc}/access/apps/{apps[name]['id']}", body)
        log(f"updated Access app {name}")
    else:
        api("POST", f"/accounts/{acc}/access/apps", body)
        log(f"created Access app {name}")


if not EMAILS:
    sys.exit("ALLOW_EMAILS is empty: refusing to create an Access app nobody can use")
ensure_app("hwdojo staging", HOST, [
    {"name": "Reviewers and Admins", "decision": "allow", "precedence": 1,
     "include": [{"email": {"email": e}} for e in EMAILS]},
    {"name": "CI service token", "decision": "non_identity", "precedence": 2,
     "include": [{"service_token": {"token_id": token_id}}]},
])
everyone = [{"name": "Everyone (signed by the provider / health only)", "decision": "bypass", "precedence": 1,
             "include": [{"everyone": {}}]}]
ensure_app("hwdojo staging webhooks", f"{HOST}/api/webhooks", everyone)
ensure_app("hwdojo staging healthz", f"{HOST}/healthz", everyone)

# ---- DNS ----
tunnel = api("GET", f"/accounts/{acc}/cfd_tunnel?is_deleted=false&name={TUNNEL}")[0]
target = f"{tunnel['id']}.cfargotunnel.com"
records = api("GET", f"/zones/{zone}/dns_records?name={HOST}")
if records:
    log(f"DNS {HOST} exists -> {records[0]['content']}")
else:
    api("POST", f"/zones/{zone}/dns_records", {"type": "CNAME", "name": HOST, "content": target, "proxied": True})
    log(f"created DNS {HOST} -> tunnel")

# ---- tunnel ingress: add one rule before the catch-all, keep everything else ----
cfg = api("GET", f"/accounts/{acc}/cfd_tunnel/{tunnel['id']}/configurations")["config"]
ingress = cfg["ingress"]
if any(r.get("hostname") == HOST for r in ingress):
    log("tunnel rule exists")
else:
    catch_all = [r for r in ingress if "hostname" not in r]
    rules = [r for r in ingress if "hostname" in r] + [{"hostname": HOST, "service": ORIGIN}] + catch_all
    cfg["ingress"] = rules
    api("PUT", f"/accounts/{acc}/cfd_tunnel/{tunnel['id']}/configurations", {"config": cfg})
    log(f"tunnel: added {HOST} -> {ORIGIN}")
    after = api("GET", f"/accounts/{acc}/cfd_tunnel/{tunnel['id']}/configurations")["config"]["ingress"]
    log("tunnel ingress now: " + json.dumps([(r.get("hostname"), r["service"]) for r in after]))
