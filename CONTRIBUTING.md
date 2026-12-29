# Contributing to venue-booking-mcp

Bug reports, test cases, and pull requests are welcome.

## Before opening a pull request

1. Keep changes focused on one issue or improvement.
2. Add or update tests for behavior changes.
3. Run the local check suite and confirm it passes:

```sh
npm ci && npm run typecheck && npm run lint && npm test
```

4. Do not include secrets, credentials, or real customer data in fixtures or tests.

## License

By contributing, you agree that your contributions are licensed under the repository's Apache-2.0 license (see `LICENSE`).
