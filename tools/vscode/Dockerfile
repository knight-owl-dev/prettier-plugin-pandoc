# VS Code on a screen nobody sees, for `make extension-check`: what the packed
# extension does in the editor itself.
#
# The release is the one the tests' grammars are from (grammars.mjs), pinned per
# architecture as <version>@sha256:<tarball digest>, as
# https://update.code.visualstudio.com/api/versions/<version>/linux-arm64/stable
# gives it.

FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c

ARG VSCODE_X64=1.151.1@sha256:c1deb877948ed2fc6245ed022871e965c75111387ca7a379006008d5386e8255
ARG VSCODE_ARM64=1.151.1@sha256:29b3a13fb1e730602330c96406a97a3afb57f95c9ec5d20e9fb59acd4b639404

ARG TARGETARCH

SHELL ["/bin/bash", "-euo", "pipefail", "-c"]

# hadolint ignore=DL3008
RUN apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl \
      libasound2 libgbm1 libgtk-3-0 libnss3 libxkbfile1 xauth xvfb; \
    rm -rf /var/lib/apt/lists/*

RUN case "${TARGETARCH}" in \
      amd64) arch=x64; pin="${VSCODE_X64}" ;; \
      arm64) arch=arm64; pin="${VSCODE_ARM64}" ;; \
      *) echo "no VS Code for ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/vscode.tar.gz \
      "https://update.code.visualstudio.com/${pin%@sha256:*}/linux-${arch}/stable"; \
    echo "${pin#*@sha256:}  /tmp/vscode.tar.gz" | sha256sum -c --status; \
    mkdir /opt/vscode; \
    tar -xzf /tmp/vscode.tar.gz -C /opt/vscode --strip-components=1; \
    rm /tmp/vscode.tar.gz

WORKDIR /work
