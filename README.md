### Hi, I'm AK 👋

I'm Akshay Kumaran, a software engineer in Atlanta. I build the systems that decide whether an AI agent did the right thing: evals, replay tests and **verdict engines** that answer *allow*, *block* or *route to a human*, with citations. Underneath that, I like distributed backends that stay correct when things go wrong.

```text
$ verdict evaluate --subject "AK"
  span  day job       voice agent testing and evals on NCR Voyix's hyperautomation team
  span  building      Tripwire: catch silent agent failures, turn them into CI tests
  span  range         Go · Rust · TypeScript · Python · Java
verdict  ALLOW
```

**Right now**
- Building **Tripwire**, which reads an agent's OpenTelemetry traces, finds runs that "succeeded" but failed the user (swallowed tool errors, tool loops, lost context, made-up numbers), clusters them, and turns any one into a replay test. The repo is private for now.
- Building **Gantry**, an event-driven delivery platform for agents in Go: registry, eval runs, a verdict engine that gates promotion, canary deploys with shadow replay.
- Practicing system design and DSA every week.

**Things I've built**

| Project | What it is | Stack |
|---|---|---|
| [Trawl](https://github.com/akshaykumaran705/trawl) | Distributed web crawler | Rust, TypeScript, Playwright |
| Project Odyssey | Clinical AI with a deterministic safety rules engine checking every answer | Python, FastAPI, MCP, Whisper |
| Autoscaling Control Plane | Dependency-aware Kubernetes autoscaler that caps concurrency instead of scaling out | Go, NATS JetStream, Temporal, OPA |
| Preflight *(in progress)* | Agentic App Store policy review | Python, LangGraph, Go, Swift |
| LedgerFlow *(in progress)* | Payments and ledger backend | Java, Spring Boot, Postgres |
| ForgeOS *(early)* | AI-native platform layer for Linux | Rust |

Hackathon builds include **Plexus** (an MCP `check_action` verdict tool for Slack), **ENGRAM** (truth maintenance on CockroachDB) and **FUSEBOX** (lineage-aware PR blocking for ML schemas).

**Toolbox:** Go · Rust · TypeScript · Python · Java · PostgreSQL · ClickHouse · NATS · Temporal · Kubernetes · OpenTelemetry · MCP · LangGraph · Next.js

MS Applied Data Analytics, Boston University · B.Tech CS, VIT  
[akshaykumaran705.github.io](https://akshaykumaran705.github.io) · [LinkedIn](https://www.linkedin.com/in/akshay-kumaran-venkatesan-a179b5112)
