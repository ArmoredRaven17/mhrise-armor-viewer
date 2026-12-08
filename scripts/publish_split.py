"""Publish the big asset folders on their own GitHub Pages sites (adapted from the Rise Monster Viewer's
scripts/publish_split.py, itself MHW's; Raven, 2026-12-08, with docs/ at 1.34 GB: "Once pushed, deploy the Github Page").

WHY: a published Pages site may be no larger than 1 GB (docs.github.com, "GitHub Pages limits") and one repo publishes
one site. docs/ is 1.34 GB with the weapons (tex 0.60, models 0.54, poses 0.19), so the folders named in FOLDERS are
each published from a repo <PREFIX><n>, and the main site's deploy (.github/workflows/deploy-pages.yml) leaves them out
of what it uploads. Pages answers any origin (Access-Control-Allow-Origin: *), so the page fetches those files by URL:
docs/asset-sites.json (written here, served by the main site) says which site holds which folder, and
docs/render/piece.js assetUrl rewrites a file's path when the page is served from github.io.

UNLIKE THE MONSTER VIEWER, the folders stay tracked in the main repo too: a clone is the whole working site, and only
the published site is split. The unit is a whole top-level folder of docs/; when one outgrows BUDGET it has to be
divided (by file name) and assetUrl taught the rule.

WHAT THE PAGE CAN REDIRECT TODAY: only the textures (every map goes through piece.js getTexture). Models and motions are
named in armor.json / weapons.json and loaded by the shared base; to move them their paths would be rewritten in
docs/app.js after the two files load.

usage (from the viewer folder):
  python scripts/publish_split.py plan     write docs/asset-sites.json, print the sizes
  python scripts/publish_split.py stage    plan, then build each site's repo under STAGE (hard links) and commit
  python scripts/publish_split.py push     stage, then create missing GitHub repos (public), turn Pages on (GitHub
                                           Actions), and push. Needs `gh` logged in.
"""
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
DOCS = os.path.join(REPO, 'docs')

# ---- settings -------------------------------------------------------------------------------------------------------
OWNER = 'ArmoredRaven17'
MAIN = 'mhrise-armor-viewer'                       # the main site (page, models, motions)
PREFIX = 'mhrise-armor-viewer-assets-'             # site n is OWNER/PREFIX<n>
FOLDERS = {'tex': 1}                               # docs/<folder> -> the site that serves it
STAGE = os.path.join(os.path.dirname(REPO), 'Rise-Asset-Sites')    # where the site repos are built
BUDGET = 900 * 1000 * 1000                         # bytes per site, under the 1 GB cap with room to grow
BRANCH = 'master'
GIT_IDENTITY_FROM = REPO                           # a repo whose local user.name / user.email to use
APP = 'MH Rise Armor Viewer'
TITLE = APP + ' assets'
GAME_NOTICE = ('Monster Hunter Rise, Monster Hunter Rise: Sunbreak and all of their models, textures, animations and '
               'data are © CAPCOM CO., LTD. All rights reserved. This is an unofficial, non-commercial fan project, not '
               'affiliated with, endorsed by, or supported by Capcom. Every asset was extracted from a personally owned '
               'copy of the game (the PC release) and is shown for reference only.')
AI_USE = ("Anthropic's [Claude Code](https://claude.com/claude-code) was used for decoding the game files, extracting "
          'assets, code generation and code assistance. However, this app was manually reviewed, tested, validated '
          'and revised by me.')
# ---------------------------------------------------------------------------------------------------------------------

SITES_JSON = os.path.join(DOCS, 'asset-sites.json')
MAIN_URL = 'https://%s.github.io/%s/' % (OWNER.lower(), MAIN)
BASE_URL = 'https://%s.github.io/%s' % (OWNER.lower(), PREFIX)
WORKFLOW = """# Publishes this repo's files to GitHub Pages (the same workflow as the viewer's own repo).
name: Deploy Pages

on:
  push:
    branches: [%s]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: .
      - id: deployment
        uses: actions/deploy-pages@v4
""" % BRANCH


def tree_size(d):
    return sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(d) for f in fs)


def plan():
    sites, used = {}, {}
    for folder, n in sorted(FOLDERS.items()):
        d = os.path.join(DOCS, folder)
        if not os.path.isdir(d):
            sys.exit('docs/%s is not there' % folder)
        sites.setdefault(n, []).append(folder)
        used[n] = used.get(n, 0) + tree_size(d)
    for n in sorted(sites):
        print('site %d: %s, %4.0f MB%s' % (n, ', '.join(sites[n]), used[n] / 1e6,
                                          '  OVER BUDGET' if used[n] > BUDGET else ''))
        if used[n] > 1e9:
            sys.exit('site %d is over 1 GB: divide a folder (see this file\'s head)' % n)
    main = tree_size(DOCS) - sum(used.values())
    print('main site: %4.0f MB%s' % (main / 1e6, '  OVER BUDGET' if main > BUDGET else ''))
    if main > 1e9:
        sys.exit('the main site is over 1 GB: move another folder out')
    doc = {'_about': 'Which Pages site serves which folder of docs/ (scripts/publish_split.py). Published, the page '
                     'fetches <folder>/<file> from base + n + "/" + <folder>/<file> (docs/render/piece.js assetUrl), '
                     'and the main site\'s deploy leaves these folders out.',
           'base': BASE_URL, 'budget': BUDGET,
           'folders': {f: str(n) for f, n in sorted(FOLDERS.items())}}
    with open(SITES_JSON, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print('wrote', SITES_JSON)
    return {str(n): sites[n] for n in sorted(sites)}


def git(cwd, *args, check=True):
    return subprocess.run(['git', *args], cwd=cwd, check=check, capture_output=True, text=True).stdout.strip()


def link_tree(src, dst):
    """dst mirrors src: hard links (copies across drives), stale files removed."""
    os.makedirs(dst, exist_ok=True)
    want = set(os.listdir(src))
    for f in os.listdir(dst):
        if f not in want:
            p = os.path.join(dst, f)
            shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
    for f in want:
        s, d = os.path.join(src, f), os.path.join(dst, f)
        if os.path.isdir(s):
            link_tree(s, d)
            continue
        if os.path.exists(d) and os.path.getsize(d) == os.path.getsize(s) and os.path.samefile(s, d):
            continue
        if os.path.exists(d):
            os.remove(d)
        try:
            os.link(s, d)
        except OSError:
            shutil.copyfile(s, d)


def site_readme(n, folders):
    return ('# %s, part %d\n\nAsset files for the [%s](%s) (%s). They are served from here because a GitHub Pages '
            'site may hold at most 1 GB; the viewer loads them from this site. Not an app on its own.\n\nBuilt by '
            '`scripts/publish_split.py` in the viewer\'s repo, https://github.com/%s/%s.\n\n## Game content\n\n%s\n\n'
            '## AI Use\n\n%s\n'
            % (TITLE, n, APP, MAIN_URL, ', '.join('`%s/`' % f for f in folders), OWNER, MAIN, GAME_NOTICE, AI_USE))


def stage(sites):
    name = git(GIT_IDENTITY_FROM, 'config', 'user.name')
    email = git(GIT_IDENTITY_FROM, 'config', 'user.email')
    os.makedirs(STAGE, exist_ok=True)
    keep = {'.git', '.github', 'README.md', '.nojekyll', 'index.html'}
    for n, folders in sites.items():
        root = os.path.join(STAGE, PREFIX + n)
        os.makedirs(root, exist_ok=True)
        if not os.path.isdir(os.path.join(root, '.git')):
            git(root, 'init', '-b', BRANCH)
        git(root, 'config', 'user.name', name)
        git(root, 'config', 'user.email', email)
        git(root, 'config', 'core.autocrlf', 'false')
        for k in os.listdir(root):                   # folders that moved away
            if k not in keep and k not in folders:
                p = os.path.join(root, k)
                shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
        for k in folders:
            link_tree(os.path.join(DOCS, k), os.path.join(root, k))
        files = {
            'README.md': site_readme(int(n), folders),
            '.nojekyll': '',
            '.github/workflows/deploy-pages.yml': WORKFLOW,
            'index.html': ('<!DOCTYPE html><meta charset="utf-8"><title>%s, part %s</title>'
                           '<meta http-equiv="refresh" content="0; url=%s"><p>Asset files for the '
                           '<a href="%s">%s</a>.</p>\n' % (TITLE, n, MAIN_URL, MAIN_URL, APP)),
        }
        for rel, text in files.items():
            p = os.path.join(root, *rel.split('/'))
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, 'w', encoding='utf-8', newline='\n') as f:
                f.write(text)
        git(root, 'add', '-A')
        if git(root, 'status', '--porcelain'):
            git(root, 'commit', '-q', '-m', 'Assets for the %s: %s\n\nCo-Authored-By: Claude Opus 5.5 '
                '<noreply@anthropic.com>' % (APP, ', '.join(folders)))
            print('site %s: committed' % n)
        else:
            print('site %s: no change' % n)


def gh(*args, check=True):
    return subprocess.run(['gh', *args], check=check, capture_output=True, text=True)


def push(sites):
    for n in sites:
        repo = PREFIX + n
        root = os.path.join(STAGE, repo)
        full = '%s/%s' % (OWNER, repo)
        if gh('repo', 'view', full, check=False).returncode != 0:
            gh('repo', 'create', full, '--public', '--description',
               'Asset files for the %s, part %s (%s)' % (APP, n, MAIN_URL))
            print('created', full)
        if not git(root, 'remote', check=False):
            git(root, 'remote', 'add', 'origin', 'https://github.com/%s.git' % full)
        pages_on = gh('api', 'repos/%s/pages' % full, check=False).returncode == 0
        if pages_on:
            allow_branch(full)
        else:
            pages_on = enable_pages(full)
        print('pushing', full, '...', flush=True)
        subprocess.run(['git', 'push', '-u', 'origin', BRANCH], cwd=root, check=True)
        if not pages_on:                              # an empty repo may refuse Pages: turn it on now, then deploy
            if not enable_pages(full):
                sys.exit('could not turn Pages on for %s' % full)
            gh('workflow', 'run', 'deploy-pages.yml', '-R', full, '--ref', BRANCH)
            print('deploy started:', full)


def enable_pages(full):
    """Pages on, deployed by GitHub Actions. Turned on while the repo is empty, GitHub's github-pages environment allows
    only `main` to deploy (2026-12-05, the monster viewer: 'Branch "master" is not allowed to deploy to github-pages
    due to environment protection rules'), so BRANCH is added to its branch policies."""
    r = gh('api', '-X', 'POST', 'repos/%s/pages' % full, '-f', 'build_type=workflow', check=False)
    print('pages on (GitHub Actions):' if r.returncode == 0 else 'pages not on yet:', full,
          '' if r.returncode == 0 else r.stderr.strip()[:200])
    if r.returncode == 0:
        allow_branch(full)
    return r.returncode == 0


def allow_branch(full):
    have = gh('api', 'repos/%s/environments/github-pages/deployment-branch-policies' % full,
              '--jq', '.branch_policies[].name', check=False).stdout.split()
    if BRANCH not in have:
        gh('api', '-X', 'POST', 'repos/%s/environments/github-pages/deployment-branch-policies' % full,
           '-f', 'name=' + BRANCH, '-f', 'type=branch', check=False)
        print('github-pages environment: %s may deploy' % BRANCH, full)


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'plan'
    d = plan()
    if cmd in ('stage', 'push'):
        stage(d)
    if cmd == 'push':
        push(d)
