"""Entry point for `python -m evolve.mcp`."""

try:
    from evolve.mcp.server import isolate_protocol_stdout, mcp
except ImportError as e:
    import sys
    print(
        f"Error: {e}\n\n"
        "The MCP server requires the 'mcp' package.\n"
        "Install it with: pip install -e '.[mcp]' from the Evolve checkout",
        file=sys.stderr,
    )
    sys.exit(1)

isolate_protocol_stdout()
mcp.run(transport="stdio")
