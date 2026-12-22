# The test image: Node for the suite and the tools, Pandoc for the oracle.
#
# The oracle asks Pandoc whether formatting changed what a document means, so
# the Pandoc here is the reader under test: the static binary its release
# publishes, pinned per architecture as <tag>@sha256:<tarball digest>. Moving
# it: docs/bumping-pandoc.md.

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

# renovate: datasource=github-release-attachments depName=jgm/pandoc
ARG PANDOC_AMD64=3.15@sha256:b1b952cf00581713d9141f571b1855bc40fc766061ea97e51bba6f48efa0ddac
# renovate: datasource=github-release-attachments depName=jgm/pandoc
ARG PANDOC_ARM64=3.15@sha256:715e5137b7594c243c4f5462ebae6d62d9d3f5bfa826f4ae833ade5e40a07052

ARG TARGETARCH

SHELL ["/bin/ash", "-eo", "pipefail", "-c"]

RUN case "${TARGETARCH}" in \
      amd64) pin="${PANDOC_AMD64}" ;; \
      arm64) pin="${PANDOC_ARM64}" ;; \
      *) echo "no Pandoc release for ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    version="${pin%@sha256:*}"; \
    name="pandoc-${version}-linux-${TARGETARCH}"; \
    wget -q -O /tmp/pandoc.tar.gz \
      "https://github.com/jgm/pandoc/releases/download/${version}/${name}.tar.gz"; \
    echo "${pin#*@sha256:}  /tmp/pandoc.tar.gz" | sha256sum -c -s; \
    tar -xzf /tmp/pandoc.tar.gz -C /tmp; \
    cp "/tmp/pandoc-${version}/bin/pandoc" /usr/local/bin/pandoc; \
    rm -rf /tmp/*

WORKDIR /work
