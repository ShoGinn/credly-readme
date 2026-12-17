# Credly README

Show your newest public Credly badges on GitHub. This Node.js 24 action has no package dependencies and needs no checkout.

Add one pair of markers to your default branch README. The action replaces everything between the literal markers, even inside code blocks. Copy only the two comment lines below.

```md
<!--START_SECTION:badges-->
<!--END_SECTION:badges-->
```

Save this workflow as `.github/workflows/badges.yml` after the action is available on main. Replace the username with the slug from your Credly profile URL. Pin the action to a reviewed commit SHA for production.

```yaml
name: Sync badges
on:
  workflow_dispatch:
  schedule:
    - cron: '17 4 * * *'
permissions:
  contents: write
jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: ShoGinn/credly-readme@main
        with:
          username: scott-ginn
          size: 80
          limit: 0
```

Size is in pixels. Zero limit includes all public accepted badges, including expired ones. A positive limit selects the newest by issue date. The optional token defaults to the workflow token.

The action writes directly to the current repository’s default branch using the README’s current file SHA. Branch rules must permit that write. Identical output creates no commit. Use trusted workflows only.

Credly’s public JSON feed is unofficial and can change. The action reads up to 100 pages and fails without writing on empty, incomplete or invalid results, or ambiguous markers. If you intentionally remove all badges, clear the section manually.

Run `node --test` on Node 24 for offline tests.
