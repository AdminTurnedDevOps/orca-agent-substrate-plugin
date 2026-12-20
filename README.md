# Substrate

Read-only Orca sidebar panel for Agent Substrate stats on the cluster named by kubeconfig current-context.

The plugin worker runs `kubectl` and `kubectl ate`, then the panel shows crash and golden-template alerts, reserved worker capacity, live worker usage, and node CPU/memory. Refresh reads current-context again. The plugin does not write to the cluster.

This is an unofficial community plugin. It is not published by the Agent Substrate project.

## Requirements

- Orca 1.4.274 or newer, with plugins turned on
- `kubectl` on `PATH` for the Orca process
- `kubectl-ate` installed so `kubectl ate` works, matching the Substrate version on the cluster
- kubeconfig current-context pointing at a Substrate cluster
- `KUBECONFIG` is honored when set; otherwise `~/.kube/config`
- metrics-server, for live worker and node usage

On Linux, the Orca CLI is `orca-ide`. `kubectl-ate` release binaries cover macOS and Linux only.

The plugin was tested against Substrate v1.0.0 and `kubectl-ate` v1.0.0. Latest Substrate at the time of writing is v1.1.0.

## Install kubectl-ate

Download the binary for the cluster's Substrate release from [agent-substrate/substrate releases](https://github.com/agent-substrate/substrate/releases). Replace the version and platform in the example below.

```sh
VERSION=v1.0.0
PLATFORM=darwin-arm64
curl -fsSL -o "kubectl-ate-${PLATFORM}" "https://github.com/agent-substrate/substrate/releases/download/${VERSION}/kubectl-ate-${PLATFORM}"
curl -fsSL -o "kubectl-ate-${PLATFORM}.sha256" "https://github.com/agent-substrate/substrate/releases/download/${VERSION}/kubectl-ate-${PLATFORM}.sha256"
shasum -a 256 -c "kubectl-ate-${PLATFORM}.sha256"
mkdir -p ~/.local/bin
install -m 0755 "kubectl-ate-${PLATFORM}" ~/.local/bin/kubectl-ate
```

`~/.local/bin` must be on `PATH`. Then confirm:

```sh
kubectl ate --version
kubectl config current-context
```

## Install the plugin

Turn on plugins in Settings → Plugins.

From Git:

1. Settings → Plugins → Add plugin → From a Git URL…
2. Paste `https://github.com/AdminTurnedDevOps/orca-agent-substrate-plugin`
3. Continue, check the resolved version and commit, then Install
4. Approve the access prompt

Or from a terminal:

```sh
orca plugin install AdminTurnedDevOps/orca-agent-substrate-plugin
```

A trusted-worker plugin runs Node.js with access to the machine. Approve it only if you trust the source. The worker uses that access to run `kubectl` and `kubectl ate`.

From a local clone:

```sh
git clone https://github.com/AdminTurnedDevOps/orca-agent-substrate-plugin.git
orca plugin install ./orca-agent-substrate-plugin
```

Settings → Plugins → Add plugin → From a folder… also installs a clone. A folder install loads as `local.substrate-stats`. Use Development folders… only while editing the plugin.

## Use

Open the Substrate panel in the right sidebar. A Git install uses plugin key `adminturneddevops.substrate-stats`. A folder or development load uses `local.substrate-stats`.

```sh
orca plugin open adminturneddevops.substrate-stats --panel substrate
```

The panel loads once when it opens. Press Refresh after the cluster or current-context changes. Switch kubeconfig context, then Refresh.

## What the panel shows

- Crashed actors and failed golden templates at the top
- Current context, Substrate version from the `ate-api-server` image tag, last refresh
- Control-plane ready counts, WorkerPool ready/desired, actor counts by state
- Worker reserved CPU, memory, and actor slots; live worker CPU/memory; node CPU/memory
- Tables for Actors, Workers, Templates, and Nodes

Empty cluster: no alerts, zeros in the summary, tables say `none yet`, node charts use cluster nodes.

If workers exist and metrics-server has no sample yet, live worker usage shows `Failed: metrics unavailable`. Press Refresh after metrics appear.

## Develop

Orca transpiles `src/main.ts` when the worker loads. There is no build step. `.orca/` holds generated types and is gitignored.

From the repository root:

```sh
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin dev load .
```

Loading a development folder needs the same trusted-worker approval. The development plugin key is `local.substrate-stats`.

## Logo

Plugin icon is Yolo, the Agent Substrate logo by Nan Hockin (Apache-2.0 or CC-BY-4.0). See `assets/NOTICE`. The right-sidebar activity icon is a monochrome silhouette of that logo: Orca sidebar icons are one theme-colored path, not a color PNG.
