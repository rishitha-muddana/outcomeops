"""Local read-only stdio MCP server for approved, de-identified snapshots."""

import json
import subprocess
from pathlib import Path
from typing import Any

from mcp.server.fastmcp import FastMCP

mcp = FastMCP("OutcomeOps")
BRIDGE = Path(__file__).with_name("tools.js")


def run(tool: str, **kwargs) -> dict[str, Any]:
    proc = subprocess.run(
        ["node", str(BRIDGE)],
        input=json.dumps({"tool": tool, **kwargs}),
        capture_output=True,
        text=True,
        timeout=15,
    )
    if proc.returncode:
        raise ValueError("Check the configured snapshot, operation ID and simulation parameters.")
    return json.loads(proc.stdout)


@mcp.tool()
def summarize_outcomes() -> dict[str, Any]:
    """Compare reported and verified results in both directions. Return ranked hypotheses and example IDs."""
    return run("summary")


@mcp.tool()
def inspect_operation(operation_id: str) -> dict[str, Any]:
    """Inspect ledger matches and operational evidence without returning account or amount."""
    return run("evidence", id=operation_id)


@mcp.tool()
def simulate_changes(changes: list[str], coverage: int = 100) -> dict[str, Any]:
    """Estimate fixes offline at 0 to 100 percent coverage. Never applies actions.

    Use the signal codes listed under "changes" by summarize_outcomes.
    """
    return run("simulate", changes=changes, coverage=coverage)


if __name__ == "__main__":
    mcp.run(transport="stdio")
