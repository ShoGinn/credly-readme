## Design boundaries

- `action.yml` defines the public inputs. In `index.js`, `run` validates options and owns GitHub authentication and the README write. Keep credentials out of Credly requests. Skip unchanged output and send the original file SHA on every update.
- `client` shares a deadline across pages and GitHub calls. `request` retries transient reads only. `badges` validates the entire feed before sorting. Keep `update` pure, limit after sorting, escape metadata and require one ordered marker pair.
- Run `node --test` on Node 24 for offline feed, rendering, retry and write checks. The read-only live check in `.github/workflows/integration.yml` calls `badges` directly. Only `.github/workflows/release.yml` manages releases and moving major tags.
