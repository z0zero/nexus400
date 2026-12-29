"""Prints one line of JSON per contract scenario: the document of the oracle and what it found wrong itself."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "oracle"))
from nxoracle.scenario import Run, load, scenario_paths  # noqa: E402

for path in scenario_paths():
    run = Run(load(path))
    print(json.dumps({"scenario": path.stem, "document": run.document, "findings": run.problems}))
