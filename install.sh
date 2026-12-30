#!/bin/sh
# Installs Evolve and connects it to Claude Code:
#   curl -fsSL https://raw.githubusercontent.com/EdwardChamberlain/Evolve/main/install.sh | sh
#
# EVOLVE_WHEEL       install this package file or URL instead of the latest release
# EVOLVE_SETUP_ARGS  arguments for `evolve setup`, such as --yes
set -eu

repo="https://github.com/EdwardChamberlain/Evolve"

main() {
    wheel="${EVOLVE_WHEEL:-}"
    if [ -z "$wheel" ]; then
        latest=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$repo/releases/latest")
        case "$latest" in
            */tag/v*) version="${latest##*/tag/v}" ;;
            *) echo "Evolve has no release to install yet. See $repo#install" >&2; exit 1 ;;
        esac
        wheel="$repo/releases/download/v$version/evolve_cad-$version-py3-none-any.whl"
    fi
    # Fetch it with curl rather than leaving it to uv, which first asks about the
    # file in a way GitHub's download links can refuse.
    case "$wheel" in
        *://*)
            downloads=$(mktemp -d)
            trap 'rm -rf "$downloads"' EXIT
            curl -fsSL -o "$downloads/${wheel##*/}" "$wheel"
            wheel="$downloads/${wheel##*/}"
            ;;
        /*) ;;
        *) wheel="$(pwd)/$wheel" ;;
    esac

    # uv installs Evolve with its own Python, so nothing else is needed.
    if ! command -v uv >/dev/null 2>&1; then
        echo "Installing uv (https://docs.astral.sh/uv/)..."
        curl -LsSf https://astral.sh/uv/install.sh | sh
        PATH="$HOME/.local/bin:$PATH"
    fi

    echo "Installing Evolve..."
    uv tool install --force --python 3.12 "evolve-cad[mcp] @ file://$wheel"
    uv tool update-shell >/dev/null 2>&1 || true
    PATH="$(uv tool dir --bin):$PATH"

    # Setup asks before each change. Read the answers from the terminal, since
    # this script itself arrives on standard input.
    # shellcheck disable=SC2086
    if (: </dev/tty) 2>/dev/null; then
        evolve setup ${EVOLVE_SETUP_ARGS:-} </dev/tty
    else
        evolve setup ${EVOLVE_SETUP_ARGS:-}
    fi
    echo
    echo "Done. Open a new terminal, then run: evolve open"
}

# Nothing runs until the whole script has arrived.
main
