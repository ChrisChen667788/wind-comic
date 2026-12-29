# Security Policy

## Supported Versions

Fixes land on `main` and ship in a new tagged release. Use the [latest stable tag](https://github.com/ChrisChen667788/wind-comic/tags) and include the exact tag or commit in reports. Tags are immutable.

| Version | Security support |
| --- | --- |
| `main` | Active development |
| Latest stable release | Supported through the next fixed release |
| Older tags and forks | Upgrade recommended. No scheduled backports. |

## Reporting a Vulnerability

**Do not disclose vulnerabilities in public GitHub or AtomGit issues, PRs or discussions.** Remove real secrets, cookies, user data and signed media URLs from examples.

Email the maintainer directly at **chenhaorui667788@gmail.com** with:

- A description of the issue and its impact
- Steps to reproduce (or a proof-of-concept)
- Affected version(s) and configuration
- Your suggested fix, if any

You should receive an acknowledgement within **72 hours**. If the issue is confirmed, we aim to release a fix within **14 days** depending on complexity, and will credit you in the release notes (unless you prefer to remain anonymous).

## Scope

In scope:

- Authentication / authorization bypass
- Server-side request forgery via API proxies
- Prompt injection that exfiltrates secrets or escalates privilege
- Path traversal or unsafe file operations in the orchestrator
- SQL injection / unsafe DB queries

Out of scope:

- Vulnerabilities in third-party AI providers (report directly to them)
- Issues that require physical access to the host
- Rate-limiting or DoS against your own dev instance
- Self-hosted deployment misconfigurations (those are your responsibility)

## Hardening Checklist for Self-Hosters

- [ ] Never commit `.env.local` — only `.env.example` is tracked
- [ ] Set strong `JWT_SECRET` (32+ random chars)
- [ ] Restrict invite codes — do not expose `/dashboard/invite` publicly
- [ ] Put your instance behind a reverse proxy with TLS
- [ ] Rotate AI provider keys regularly
- [ ] Monitor SQLite DB file (`data/qfmj.db`) — back it up, restrict file perms

- [ ] For PostgreSQL, restrict database privileges, protect connection settings and test restores on an isolated instance. See [deployment options](docs/DEPLOYMENT.md).
- [ ] Set provider spending limits and review who can trigger generation before exposing the service to other users.
