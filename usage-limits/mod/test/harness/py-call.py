#!/usr/bin/env python3
"""Calls functions of a Python helper from a Node test: py-call.py <helper.py>, with calls on stdin
as JSON [{"fn": name, "args": [...]}, ...]; prints the results as a JSON list."""
import importlib.util, json, sys

sys.dont_write_bytecode = True  # no __pycache__ in the mod's folder (Herdr reloads the mod on any file there)

spec = importlib.util.spec_from_file_location("helper", sys.argv[1])
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
out = []
for call in json.load(sys.stdin):
    out.append(getattr(helper, call["fn"])(*call.get("args", [])))
print(json.dumps(out))
