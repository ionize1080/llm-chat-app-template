"""Insert/update only the presentation origin route in a remotely managed Tunnel."""
import argparse
import json
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("tunnel_id")
parser.add_argument("hostname")
args = parser.parse_args()

def cf(*parts):
    return json.loads(subprocess.check_output(["cf", "tunnels", "config", *parts, "-q"]))

state = cf("get", args.tunnel_id)
config = state["config"]
prefix = "^/veaix-slide-assets/v1/"
rule = {"hostname":args.hostname,"path":prefix,"service":"http://127.0.0.1:8093",
        "originRequest":{"tcpKeepAlive":15,"connectTimeout":8,"keepAliveTimeout":120,
                         "keepAliveConnections":16,"disableChunkedEncoding":False}}
others = [r for r in config["ingress"] if not(r.get("hostname")==args.hostname and r.get("path")==prefix)]
if not any(r.get("hostname")==args.hostname for r in others):
    raise SystemExit("The hostname must already route to this tunnel")
expected = [rule,*others]
if config["ingress"] != expected:
    if cf("get",args.tunnel_id)["version"] != state["version"]:
        raise SystemExit("Tunnel changed during this operation")
    config["ingress"]=expected
    cf("update",args.tunnel_id,"--body",json.dumps({"config":config}))
if cf("get",args.tunnel_id)["config"]["ingress"] != expected:
    raise SystemExit("Unexpected Tunnel routing after update")
print("Presentation origin route verified")
