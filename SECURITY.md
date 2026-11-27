# Security policy

## Scope

`croncage` is a defensive validation library for cron expressions accepted across a trust boundary. Security reports are especially important for parser confusion, injection filtering bypasses, unbounded scheduling searches, incorrect frequency calculations, prototype pollution, terminal escape injection, and differences between the ESM and CommonJS builds.

## Reporting

Please report vulnerabilities through the repository's private security advisory flow when available. Do not open a public issue with exploit details before a maintainer has had a reasonable opportunity to investigate.

Include a minimal expression or API input, the expected behavior, the observed behavior, the Node.js version, the operating system, and whether the ESM or CommonJS entry point was used.

## Operational guidance

- Keep `@reboot`, Quartz modifiers, seconds, and wraparound ranges disabled unless the scheduler genuinely implements those dialects.
- Treat low and medium findings as review signals, not as proof of safety or danger by themselves.
- Use a unique tenant seed with `suggestJitteredCron`.
- Validate expressions before storing them and again before enrolling them into a worker.
- Keep worker isolation, authentication, authorization, and resource quotas as separate controls.
