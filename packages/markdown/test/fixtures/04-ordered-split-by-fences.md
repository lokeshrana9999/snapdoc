1. Confirm the service is healthy:

```bash
curl -fsS localhost:3000/api/health
```

2. Dry-run the queue:

```bash
queue-cli summary --dry-run
```

3. Replay at a capped rate:

```bash
queue-cli replay --rate-limit 25
```

4. Post the summary in `#oncall`.
