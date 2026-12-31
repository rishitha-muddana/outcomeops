"""Run the three tools through a real stdio client and server handshake."""

import asyncio
from pathlib import Path
import sys

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def main():
    server = StdioServerParameters(
        command=sys.executable, args=[str(Path(__file__).with_name("agent_tools.py"))]
    )
    async with stdio_client(server) as streams, ClientSession(*streams) as session:
        await session.initialize()
        tools = await session.list_tools()
        assert len(tools.tools) == 3
        report = await session.call_tool("summarize_outcomes", {})
        assert not report.isError, report
        cause = report.structuredContent["signals"][0]
        evidence = await session.call_tool("inspect_operation", {"operation_id": cause["example"]})
        assert evidence.structuredContent["hypothesis"] == "FIELD_MISSING"
        estimate = await session.call_tool("simulate_changes", {"changes": [cause["key"]]})
        assert estimate.structuredContent["estimated"]["verified"] == 2271
        print("MCP handshake and 3 read-only tools passed.")


if __name__ == "__main__":
    asyncio.run(main())
