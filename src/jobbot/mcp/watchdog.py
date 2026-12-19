"""What ends an agent run that goes nowhere (AIHawk apply.py `_Watch`).

The same calls with the same results, in a cycle of up to LOOP_CYCLE calls, are warned at LOOP_WARN
repeats and stopped at LOOP_STOP (Gemini CLI stops at five repeats of up to five calls; OpenClaw counts a
repeat only when the result is the same too, so ArrowDown down a long list is not a loop). AIHawk's
second check, a model reading the last calls, is left out: it costs a call, and the step limit in the
guard ends the loops it would catch.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any

LOOP_CYCLE, LOOP_WARN, LOOP_STOP = 5, 3, 5


class Watch:
    def __init__(self) -> None:
        self.marks: list[str] = []
        self.names: list[str] = []
        self.warned = False

    def saw(self, name: str, arguments: dict[str, Any], answer: str) -> None:
        payload = json.dumps([name, arguments, answer], sort_keys=True, ensure_ascii=False, default=str)
        self.marks.append(hashlib.sha256(payload.encode()).hexdigest())
        self.names.append(name)

    def _repeats(self, times: int) -> int:
        """The length of the cycle the calls end with, repeated `times` in a row; 0 when there is none."""
        marks = self.marks
        for cycle in range(1, LOOP_CYCLE + 1):
            span = cycle * times
            if len(marks) >= span and all(
                marks[-span + at] == marks[-span + at % cycle] for at in range(span)
            ):
                return cycle
        return 0

    def after(self) -> tuple[str, str]:
        """After a call: why the run ends, and a warning for the model; each "" when there is nothing."""
        if cycle := self._repeats(LOOP_STOP):
            calls = ", ".join(self.names[-cycle:])
            return f"going round in circles: {calls}, {LOOP_STOP} times in a row with the same results", ""
        cycle = self._repeats(LOOP_WARN)
        warning = ""
        if cycle and not self.warned:
            warning = (
                f"Your last {cycle * LOOP_WARN} calls are the same {cycle} call(s) {LOOP_WARN} times, "
                "with the same results each time: nothing on the page changes. Do something else."
            )
        self.warned = bool(cycle)
        return "", warning
