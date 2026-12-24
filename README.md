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
| image-fallback | false | On GitHub.com, try resized Credly URLs when the original is unavailable through GitHub’s image proxy. |
| token | github.token | Token with contents write access to the current repository |

Use trusted workflows only. The action commits directly to the default branch, so branch rules must allow that write. For a fixed version replace `v1` with a reviewed full commit SHA from a release.

## Troubleshooting

The action checks up to 100 pages within a 60-second network budget. Empty, incomplete or invalid feeds and ambiguous markers stop the update. If you remove every badge, clear the section manually.

For badges that load on Credly but appear broken on GitHub.com, add `image-fallback: 'true'` under `with`. Some originals, such as the [Vault Technical Sales Intermediate badge](https://www.credly.com/badges/c5ff3a65-945a-444a-8dd3-48a61c0e377d/public_url), are served as generic binary data and rejected by GitHub's image proxy. The action prefers the original and tries Credly-hosted resized images when needed. The `size` input still controls display dimensions. GitHub Enterprise Server uses original URLs.

Image checks have up to ten seconds and leave time for the README write. If the proxy, Markdown API, or all candidates for a badge fail, the action warns, keeps a recognized existing variant or the original URL, and continues the sync. The checks verify image delivery and content type. Resized artwork can differ in appearance, and proxy caching can affect results.

Unchanged output creates no commit. If the README changes during a run, GitHub can reject the write. Check the current README before rerunning. The token goes only to GitHub.

## Contributing and releases

Run `node --test` with Node 24 and include a regression test for behavior changes. The weekly Credly feed check reads the public example profile without updating a README.

Use Conventional Commits for squash titles. On pushes to main, Release Please updates a release PR with the changelog and next version. A `fix:` bumps the patch, a `feat:` bumps the minor, and a breaking change marked with `!` or a `BREAKING CHANGE:` footer bumps the major. Documentation, CI and routine maintenance alone do not trigger releases.

Review the version, changelog and checks before merging the release PR. Merging it publishes the GitHub release. The published event advances the matching major tag. Never reuse an exact version tag. Check the Marketplace listing separately after publication.

[MIT](LICENSE). Independent project using an unofficial public feed that can change. No affiliation with Credly.

### Major tag maintenance

Install a dedicated private GitHub App only on this repository with Contents, Pull requests and Workflows read/write permissions. Disable webhooks. Set the Actions variable `RELEASE_APP_CLIENT_ID` and secret `RELEASE_APP_PRIVATE_KEY` (the full PEM). Release PRs use Contents and Pull requests access. Publication also requests Workflows access so it can tag a release commit after workflow changes on main. The separate tag job requests Contents and Workflows access only for pending changes.

To repair or verify an alias, run **Release** on main with the affected major tag, such as `v1`. This creates no draft. The job selects the highest published stable version in that major, skips matching tags and verifies any change. Exact version tags stay untouched.
