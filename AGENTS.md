## Design boundaries

- `action.yml` defines the public inputs. In `index.js`, `run` validates options and owns GitHub authentication and the README write. Keep credentials out of Credly requests. Skip unchanged output and send the original file SHA on every update.
- `client` shares a deadline across pages and GitHub calls. `request` retries transient reads only. `badges` validates the entire feed before sorting. Keep `update` pure, limit after sorting, escape metadata and require one ordered marker pair.
- Run `node --test` on Node 24 for offline feed, rendering, retry and write checks. The read-only live check in `.github/workflows/integration.yml` checks the public feed and image selection through GitHub. `.github/workflows/release.yml` runs Release Please on main. Let its release PR own `version.txt` and `CHANGELOG.md`. Keep the release PR token separate from the tag writer. Use `.github/scripts/sync-major.sh` for published major tags and manual Actions recovery.
Run `bash .github/scripts/test-sync-major.sh` to exercise tag selection and write failures with a fake GitHub CLI.
