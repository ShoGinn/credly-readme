# Credly README Sync

Show public Credly badges in your GitHub README. Each image links to its verification page. The action runs on Node.js 24 with no package dependencies or checkout step.

<a href="https://www.credly.com/badges/b496c8fb-f3db-45dd-becb-b2dfe01c28cb/public_url"><img src="https://images.credly.com/images/80d8a06a-c384-42bf-ad36-db81bce5adce/blob" alt="CompTIA Security+ ce Certification" width="80" height="80"></a>

## Setup

Copy these two lines into your default branch README. Use exactly one pair. The action replaces everything between the literal markers, even in code blocks.

```md
<!--START_SECTION:badges-->
<!--END_SECTION:badges-->
```

Save this as `.github/workflows/badges.yml`. Replace `scott-ginn` with the slug from your public Credly profile. Run it once from Actions or wait for the daily schedule.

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
      - uses: ShoGinn/credly-readme@v1
        with:
          username: scott-ginn
```

| Input | Default | Meaning |
| --- | --- | --- |
| username | Required | Credly profile slug |
| size | 80 | Square image width and height in pixels |
| limit | 0 | All public accepted badges, including expired ones. Use a positive integer for the newest N by issue date. |
| token | github.token | Token with contents write access to the current repository |

Use trusted workflows only. The action commits directly to the default branch, so branch rules must allow that write. For a fixed version replace `v1` with a reviewed full commit SHA from a release.

## Troubleshooting

The action checks up to 100 pages within a 60-second network budget. Empty, incomplete or invalid feeds and ambiguous markers stop the update. Check your profile visibility and marker count. If you remove every badge, clear the section manually.

Unchanged output creates no commit. If the README changes during a run, GitHub can reject the write. Check the current README before rerunning. The token goes only to GitHub.

## Contributing and releases

Run `node --test` with Node 24 and include a regression test for behavior changes. The weekly Credly feed check reads the public example profile without updating a README.

Maintainers run **Release** on main and select patch for fixes, minor for compatible additions or major for breaking changes (also for the first v1.0.0). Review the draft and target commit, select Marketplace publication and publish through GitHub. Published stable releases advance their major tag. Never reuse an exact version tag.

[MIT](LICENSE). Independent project using an unofficial public feed that can change. No affiliation with Credly.

### Major tag maintenance

Install a dedicated private GitHub App only on this repository with Contents and Workflows read/write permissions. Disable webhooks. Set the Actions variable `RELEASE_APP_CLIENT_ID` and secret `RELEASE_APP_PRIVATE_KEY` (the full PEM). The release job requests a short-lived installation token only when a tag needs to change.

To repair or verify an alias, run **Release** on main with **sync** and the affected major tag, such as `v1`. This creates no draft. The job selects the highest published stable version in that major, skips matching tags and verifies any change. Exact version tags stay untouched.
