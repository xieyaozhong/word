#!/usr/bin/env bash
# 把結果放到一個分支上，方便拿來看
rm -rf /tmp/result && cp -r "$1" /tmp/result && cd /tmp/result && git init -q && git add -A && git -c user.name=ci -c user.email=ci@users.noreply.github.com commit -qm "測試結果 $(date +%H:%M:%S)" && git push -q --force "https://x-access-token:$GH_TOKEN@github.com/$GITHUB_REPOSITORY" "HEAD:refs/heads/$2" && echo 放好了
