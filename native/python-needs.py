"""Which Python modules are installed for this Python, for `cut0 doctor`.

usage: python-needs.py <module>...

Prints one JSON line:
{"python": "3.11.9", "managed": false, "modules": {"numpy": true, "cv2": false}}.
A module is looked up, never imported. What this Python runs at every start of its own (its .pth
files, what PYTHONPATH names) runs here too, as it does for the helpers cut0 starts with it.
managed is true when pip refuses to install into this Python (PEP 668) and a virtual
environment is needed.
"""
import importlib.util
import json
import os
import sys
import sysconfig


def has(name):
    try:
        return importlib.util.find_spec(name) is not None
    except Exception:
        return False


def managed():
    if sys.prefix != sys.base_prefix:
        return False
    return os.path.isfile(os.path.join(sysconfig.get_path("stdlib"), "EXTERNALLY-MANAGED"))


print(json.dumps({
    "python": "%d.%d.%d" % sys.version_info[:3],
    "managed": managed(),
    "modules": {name: has(name) for name in sys.argv[1:]},
}))
