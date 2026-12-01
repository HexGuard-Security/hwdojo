#!/usr/bin/env python3
"""
Puts production's /admin and /api/admin behind Cloudflare Access (the admin decision:
Access + a recent sign-in + the Admin role). Idempotent.
  CLOUDFLARE_API_TOKEN=… ALLOW_EMAILS=a@x,b@y python3 ops/cloudflare_admin.py
Staging needs nothing extra: the whole staging host is already behind Access.
"""
import json, os, sys, urllib.request

TOKEN = os.environ["CLOUDFLARE_API_TOKEN"]
EMAILS = [e.strip() for e in os.environ.get("ALLOW_EMAILS", "").split(",") if e.strip()]
APPS = {"hwdojo admin": "hwdojo.com/admin", "hwdojo admin api": "hwdojo.com/api/admin"}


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


if not EMAILS:
    sys.exit("ALLOW_EMAILS is empty: refusing to create an Access app nobody can use")
acc = api("GET", "/accounts")[0]["id"]
existing = {a["name"]: a for a in api("GET", f"/accounts/{acc}/access/apps")}
policies = [{"name": "Admins", "decision": "allow", "precedence": 1, "include": [{"email": {"email": e}} for e in EMAILS]}]
for name, domain in APPS.items():
    body = {"name": name, "domain": domain, "type": "self_hosted", "session_duration": "12h", "app_launcher_visible": False, "policies": policies}
    if name in existing:
        api("PUT", f"/accounts/{acc}/access/apps/{existing[name]['id']}", body)
        print(f"==> updated Access app {name} ({domain})", file=sys.stderr)
    else:
        api("POST", f"/accounts/{acc}/access/apps", body)
        print(f"==> created Access app {name} ({domain})", file=sys.stderr)
