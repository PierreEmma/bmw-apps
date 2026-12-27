#!/usr/bin/env python3
"""RideTube (Japanese titles) build: emit the verified prebuilt package.

Upstream RideTube is published as a built OAP package, not as kit
source, so this repository carries the exact package that was
verified on the car (upstream 0.7.4 + Japanese glyph atlas, version
0.7.5) and the build simply places it where the Store expects it:
MGU_OUT/<id>@<version>.tgz, or dist/<id>@<version>.tgz in the repo
copy when the entry's "output" names that path. No network, no SDK.
"""
import os, shutil, sys

app_id = sys.argv[1] if len(sys.argv) > 1 else "jap_ridetube"
version = sys.argv[2] if len(sys.argv) > 2 else "0.7.5"
here = os.path.dirname(os.path.abspath(__file__))
src = os.path.join(here, "package", "%s@%s.tgz" % (app_id, version))
name = "%s@%s.tgz" % (app_id, version)
out_dir = os.environ.get("MGU_OUT") or os.path.join(os.getcwd(), "dist")
os.makedirs(out_dir, exist_ok=True)
shutil.copyfile(src, os.path.join(out_dir, name))
print("built", os.path.join(out_dir, name))
